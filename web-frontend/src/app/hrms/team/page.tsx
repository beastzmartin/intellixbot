'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRightLeft,
  BarChart3,
  Briefcase,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Users,
} from 'lucide-react';
import { ApprovalCenter } from '@/components/approvals/ApprovalCenter';
import { DelegationsPanel } from '@/components/approvals/DelegationsPanel';
import { EmployeeCodeTag, EmployeeStatusBadge, HrmsShell } from '@/components/hrms/HrmsShell';
import { LifecycleStatusBadge, SectionTabBar } from '@/components/hrms/LifecycleSubNav';
import { NativeModalDialog } from '@/components/hrms/PayrollSubNav';
import { hrmsApi, type HrmsOrgStructure } from '@/lib/api/hrms.api';
import { hrmsLifecycleApi } from '@/lib/api/hrms-lifecycle.api';
import { hrmsPart05Api } from '@/lib/api/hrms-part05.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

type ManagerTab = 'overview' | 'approvals' | 'reviews' | 'hiring_transfers' | 'delegations';

export default function HrmsManagerHubPage() {
  const { activeWorkspaceId: wsId, hasPermission } = useWorkspace();
  const [tab, setTab] = useState<ManagerTab>('overview');
  const [hub, setHub] = useState<any>(null);
  const [org, setOrg] = useState<HrmsOrgStructure | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showTransferModal, setShowTransferModal] = useState(false);
  const [transferForm, setTransferForm] = useState({
    employeeId: '',
    targetDepartmentId: '',
    targetBranchId: '',
    effectiveDate: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10),
    reason: '',
  });

  const [showReqModal, setShowReqModal] = useState(false);
  const [reqForm, setReqForm] = useState({
    title: '',
    vacancyCount: '1',
    employmentType: 'FULL_TIME',
    workMode: 'HYBRID',
    justification: '',
  });

  const [probationTarget, setProbationTarget] = useState<any | null>(null);
  const [probationForm, setProbationForm] = useState({
    outcome: 'CONFIRM' as 'CONFIRM' | 'EXTEND' | 'TERMINATE',
    extensionDays: '30',
    notes: '',
  });

  const canDecideTransfers = hasPermission('hrms.employees.edit') || hasPermission('hrms.org.manage');

  const loadHub = useCallback(async () => {
    if (!wsId) return;
    setLoading(true);
    setError(null);
    try {
      const [data, structure] = await Promise.all([
        hrmsPart05Api.getManagerHub(wsId),
        hrmsApi.getStructure(wsId).catch(() => null),
      ]);
      setHub(data);
      setOrg(structure);
    } catch (e: any) {
      setError(e?.message || 'Unable to load Manager Self-Service hub');
    } finally {
      setLoading(false);
    }
  }, [wsId]);

  useEffect(() => {
    void loadHub();
  }, [loadHub]);

  const handleRequestTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsId) return;
    setBusy(true);
    setError(null);
    try {
      await hrmsPart05Api.createTeamTransfer(wsId, {
        employeeId: transferForm.employeeId || hub?.availability?.[0]?.id,
        targetDepartmentId: transferForm.targetDepartmentId || undefined,
        targetBranchId: transferForm.targetBranchId || undefined,
        effectiveDate: transferForm.effectiveDate,
        reason: transferForm.reason,
      });
      setShowTransferModal(false);
      setTransferForm({ employeeId: '', targetDepartmentId: '', targetBranchId: '', effectiveDate: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10), reason: '' });
      setNotice('Team transfer request submitted for HR approval.');
      await loadHub();
    } catch (err: any) {
      setError(err?.message || 'Failed to submit transfer request');
    } finally {
      setBusy(false);
    }
  };

  const handleDecideTransfer = async (id: string, decision: 'APPROVED' | 'REJECTED') => {
    if (!wsId) return;
    setBusy(true);
    try {
      await hrmsPart05Api.decideTeamTransfer(wsId, id, { decision });
      setNotice(`Transfer request ${decision.toLowerCase()}.`);
      await loadHub();
    } catch (err: any) {
      setError(err?.message || 'Failed to update transfer request');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateRequisition = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsId) return;
    setBusy(true);
    setError(null);
    try {
      await hrmsLifecycleApi.createRequisition(wsId, {
        title: reqForm.title,
        vacancyCount: Number(reqForm.vacancyCount || 1),
        employmentType: reqForm.employmentType,
        workMode: reqForm.workMode,
        justification: reqForm.justification,
      });
      setShowReqModal(false);
      setReqForm({ title: '', vacancyCount: '1', employmentType: 'FULL_TIME', workMode: 'HYBRID', justification: '' });
      setNotice('Hiring requisition submitted for approval.');
      await loadHub();
    } catch (err: any) {
      setError(err?.message || 'Failed to create hiring requisition');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitProbation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsId || !probationTarget) return;
    setBusy(true);
    try {
      await hrmsLifecycleApi.submitProbationReview(wsId, probationTarget.id, {
        outcome: probationForm.outcome,
        extensionDays: probationForm.outcome === 'EXTEND' ? Number(probationForm.extensionDays || 30) : undefined,
        notes: probationForm.notes,
      });
      setProbationTarget(null);
      setNotice('Probation review submitted for HR confirmation.');
      await loadHub();
    } catch (err: any) {
      setError(err?.message || 'Failed to submit probation review');
    } finally {
      setBusy(false);
    }
  };

  const summary = hub?.summary || {};
  const teamMembers = hub?.availability || [];
  const upcomingLeaves = hub?.upcomingLeaves || [];
  const probationsDue = hub?.probationPlans || [];
  const hiringRequisitions = hub?.requisitions || [];

  return (
    <HrmsShell
      title="Manager Self-Service Hub"
      subtitle="Team availability, direct reports, centralized HRMS approvals, probation and performance assessments, hiring requests, transfers, and delegations."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowReqModal(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium hover:bg-surface-hover"
          >
            <Briefcase className="h-3.5 w-3.5" /> Request hire
          </button>
          <button
            type="button"
            onClick={() => setShowTransferModal(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium hover:bg-surface-hover"
          >
            <ArrowRightLeft className="h-3.5 w-3.5" /> Request transfer
          </button>
          {hasPermission('hrms.analytics.view') && (
            <Link
              href="/hrms/analytics"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-foreground px-3 text-xs font-medium text-background hover:opacity-90"
            >
              <BarChart3 className="h-3.5 w-3.5" /> Team reports
            </Link>
          )}
        </div>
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

      {/* Availability KPI strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        <div className="rounded-xl border border-border bg-card p-3.5">
          <p className="text-[11px] text-muted-foreground">Team size</p>
          <p className="mt-1 text-xl font-semibold tabular-nums">{summary.teamSize ?? 0}</p>
        </div>
        <div className="rounded-xl border border-border bg-card p-3.5">
          <p className="text-[11px] text-muted-foreground">Present today</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">{summary.presentToday ?? 0}</p>
        </div>
        <div className="rounded-xl border border-border bg-card p-3.5">
          <p className="text-[11px] text-muted-foreground">On leave today</p>
          <p className="mt-1 text-xl font-semibold tabular-nums">{summary.onLeaveToday ?? 0}</p>
        </div>
        <div className="rounded-xl border border-border bg-card p-3.5">
          <p className="text-[11px] text-muted-foreground">Working remotely</p>
          <p className="mt-1 text-xl font-semibold tabular-nums">{summary.wfhToday ?? 0}</p>
        </div>
        <div className="rounded-xl border border-border bg-card p-3.5">
          <p className="text-[11px] text-muted-foreground">On-Duty today</p>
          <p className="mt-1 text-xl font-semibold tabular-nums">{summary.onDutyToday ?? 0}</p>
        </div>
        <div className="rounded-xl border border-border bg-card p-3.5">
          <p className="text-[11px] text-muted-foreground">Pending approvals</p>
          <p className="mt-1 text-xl font-semibold tabular-nums">{summary.pendingApprovalsCount ?? 0}</p>
        </div>
        <div className="rounded-xl border border-border bg-card p-3.5">
          <p className="text-[11px] text-muted-foreground">Month closing</p>
          <p className="mt-1 font-mono text-sm font-semibold tabular-nums">{hub?.monthlyPeriodStatus?.status || 'OPEN'}</p>
        </div>
      </div>

      <SectionTabBar
        label="Manager hub sections"
        active={tab}
        onSelect={(v: string) => setTab(v as ManagerTab)}
        tabs={[
          { id: 'overview', label: 'Team & availability' },
          { id: 'approvals', label: 'HRMS approval inbox' },
          { id: 'reviews', label: 'Probation & performance' },
          { id: 'hiring_transfers', label: 'Hiring & transfers' },
          { id: 'delegations', label: 'Approval delegations' },
        ]}
      />

      {loading ? (
        <div className="h-48 animate-pulse rounded-xl border border-border bg-card" />
      ) : (
        <>
          {tab === 'overview' && (
            <div className="grid gap-5 lg:grid-cols-3">
              <section className="rounded-xl border border-border bg-card p-5 space-y-3 lg:col-span-2">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                    <Users className="h-4 w-4 text-muted-foreground" /> Direct & scoped reports
                  </h3>
                  <span className="text-xs text-muted-foreground">Scope: {hub?.scope || 'TEAM'}</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border text-muted-foreground">
                      <tr>
                        <th className="pb-2 font-medium">Employee</th>
                        <th className="pb-2 font-medium">Department</th>
                        <th className="pb-2 font-medium">Today</th>
                        <th className="pb-2 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {teamMembers.map((m: any) => (
                        <tr key={m.id}>
                          <td className="py-2.5">
                            <div className="flex items-center gap-2">
                              <EmployeeCodeTag code={m.employeeCode} />
                              <div>
                                <Link href={`/hrms/employees/${m.id}`} className="font-medium text-foreground hover:underline">
                                  {m.fullName}
                                </Link>
                                <p className="text-[11px] text-muted-foreground">{m.designation || 'Member'}</p>
                              </div>
                            </div>
                          </td>
                          <td className="py-2.5 text-muted-foreground">{m.department?.name || m.departmentName || '—'}</td>
                          <td className="py-2.5"><LifecycleStatusBadge status={m.todayStatus} /></td>
                          <td className="py-2.5"><EmployeeStatusBadge status={m.status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="rounded-xl border border-border bg-card p-5 space-y-3">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                  <Calendar className="h-4 w-4 text-muted-foreground" /> Upcoming team leaves (14d)
                </h3>
                {upcomingLeaves.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No approved team absences in the next 14 days.</p>
                ) : (
                  <div className="space-y-2">
                    {upcomingLeaves.map((l: any) => (
                      <div key={l.id} className="rounded-lg border border-border bg-surface p-2.5">
                        <p className="text-xs font-medium text-foreground">{l.employee?.fullName}</p>
                        <p className="text-[11px] text-muted-foreground tabular-nums">
                          {String(l.startDate).slice(0, 10)} → {String(l.endDate).slice(0, 10)}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {tab === 'approvals' && <ApprovalCenter defaultModule="HRMS" />}

          {tab === 'reviews' && (
            <div className="grid gap-5 lg:grid-cols-2">
              <section className="rounded-xl border border-border bg-card p-5 space-y-3">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                  <ClipboardCheck className="h-4 w-4 text-muted-foreground" /> Probation reviews due
                </h3>
                {probationsDue.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No upcoming probation reviews in the next 30 days.</p>
                ) : (
                  <div className="space-y-2.5">
                    {probationsDue.map((p: any) => (
                      <div key={p.id} className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface p-3">
                        <div>
                          <p className="text-xs font-medium text-foreground">{p.employee?.fullName}</p>
                          <p className="text-[11px] text-muted-foreground tabular-nums">
                            Ends {p.probationEndDate ? String(p.probationEndDate).slice(0, 10) : '—'} · {p.probationStatus}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setProbationTarget(p)}
                          className="rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium hover:bg-surface-hover"
                        >
                          Review
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="rounded-xl border border-border bg-card p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-foreground">Pending team performance reviews</h3>
                  <Link href="/hrms/performance" className="text-xs text-muted-foreground hover:text-foreground">Open reviews</Link>
                </div>
                {(hub?.pendingReviews || []).length === 0 ? (
                  <p className="text-xs text-muted-foreground">All team reviews are up to date.</p>
                ) : (
                  <div className="space-y-2.5">
                    {hub.pendingReviews.map((r: any) => (
                      <div key={r.id} className="flex items-center justify-between rounded-lg border border-border bg-surface p-3">
                        <div>
                          <p className="text-xs font-medium text-foreground">{r.employee?.fullName}</p>
                          <p className="text-[11px] text-muted-foreground">{r.cycle?.name}</p>
                        </div>
                        <LifecycleStatusBadge status={r.status} />
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {tab === 'hiring_transfers' && (
            <div className="grid gap-5 lg:grid-cols-2">
              <section className="rounded-xl border border-border bg-card p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-foreground">Hiring requisitions</h3>
                  <button type="button" onClick={() => setShowReqModal(true)} className="rounded-md border border-border px-2.5 py-1 text-xs font-medium hover:bg-surface-hover">
                    New request
                  </button>
                </div>
                {hiringRequisitions.map((r: any) => (
                  <div key={r.id} className="flex items-center justify-between rounded-lg border border-border bg-surface p-3">
                    <div>
                      <p className="text-xs font-medium text-foreground">{r.title}</p>
                      <p className="text-[11px] text-muted-foreground tabular-nums">
                        {r.requisitionNumber} · {r.vacancyCount} openings · {r.workMode}
                      </p>
                    </div>
                    <LifecycleStatusBadge status={r.status} />
                  </div>
                ))}
              </section>

              <section className="rounded-xl border border-border bg-card p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-foreground">Team transfer requests</h3>
                  <button type="button" onClick={() => setShowTransferModal(true)} className="rounded-md border border-border px-2.5 py-1 text-xs font-medium hover:bg-surface-hover">
                    Request transfer
                  </button>
                </div>
                {(hub?.transferRequests || []).map((t: any) => (
                  <div key={t.id} className="rounded-lg border border-border bg-surface p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-xs font-medium text-foreground">{t.employee?.fullName}</p>
                        <p className="text-[11px] text-muted-foreground tabular-nums">
                          {t.requestNumber} · Effective {String(t.effectiveDate).slice(0, 10)}
                        </p>
                      </div>
                      <LifecycleStatusBadge status={t.status} />
                    </div>
                    <p className="text-[11px] text-muted-foreground">{t.reason}</p>
                    {canDecideTransfers && t.status === 'PENDING_APPROVAL' && (
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDecideTransfer(t.id, 'APPROVED')}
                          className="inline-flex h-7 items-center gap-1 rounded-md bg-foreground px-2.5 text-[11px] font-medium text-background"
                        >
                          <CheckCircle2 className="h-3 w-3" /> Approve transfer
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDecideTransfer(t.id, 'REJECTED')}
                          className="h-7 rounded-md border border-border px-2.5 text-[11px] font-medium hover:bg-surface-hover"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </section>
            </div>
          )}

          {tab === 'delegations' && wsId && (
            <DelegationsPanel
              workspaceId={wsId}
              canCreate={true}
              canManage={hasPermission('hrms.settings.manage')}
            />
          )}
        </>
      )}

      {/* Transfer Modal */}
      <NativeModalDialog open={showTransferModal} onClose={() => setShowTransferModal(false)} title="Request team transfer">
        <form onSubmit={handleRequestTransfer} className="space-y-3">
          <div>
            <label htmlFor="trf-emp" className="block text-xs font-medium text-muted-foreground">Team member</label>
            <select id="trf-emp" required value={transferForm.employeeId} onChange={(e) => setTransferForm((f) => ({ ...f, employeeId: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm">
              <option value="">Select employee</option>
              {teamMembers.map((m: any) => (
                <option key={m.id} value={m.id}>{m.fullName} ({m.employeeCode})</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="trf-dept" className="block text-xs font-medium text-muted-foreground">Target department</label>
              <select id="trf-dept" value={transferForm.targetDepartmentId} onChange={(e) => setTransferForm((f) => ({ ...f, targetDepartmentId: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm">
                <option value="">Keep current</option>
                {(org?.departments || []).map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="trf-branch" className="block text-xs font-medium text-muted-foreground">Target branch</label>
              <select id="trf-branch" value={transferForm.targetBranchId} onChange={(e) => setTransferForm((f) => ({ ...f, targetBranchId: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm">
                <option value="">Keep current</option>
                {(org?.branches || []).map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="trf-date" className="block text-xs font-medium text-muted-foreground">Effective date</label>
            <input id="trf-date" type="date" required value={transferForm.effectiveDate} onChange={(e) => setTransferForm((f) => ({ ...f, effectiveDate: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm" />
          </div>
          <div>
            <label htmlFor="trf-reason" className="block text-xs font-medium text-muted-foreground">Business justification</label>
            <textarea id="trf-reason" rows={2} required value={transferForm.reason} onChange={(e) => setTransferForm((f) => ({ ...f, reason: e.target.value }))} className="mt-1 w-full rounded-lg border border-border bg-background p-2.5 text-sm" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowTransferModal(false)} className="h-8 rounded-lg border border-border px-3 text-xs">Cancel</button>
            <button type="submit" disabled={busy} className="h-8 rounded-lg bg-foreground px-3 text-xs font-medium text-background">Submit transfer</button>
          </div>
        </form>
      </NativeModalDialog>

      {/* Hiring Requisition Modal */}
      <NativeModalDialog open={showReqModal} onClose={() => setShowReqModal(false)} title="Submit hiring requisition">
        <form onSubmit={handleCreateRequisition} className="space-y-3">
          <div>
            <label htmlFor="req-title" className="block text-xs font-medium text-muted-foreground">Role title</label>
            <input id="req-title" required value={reqForm.title} onChange={(e) => setReqForm((f) => ({ ...f, title: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm" />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label htmlFor="req-cnt" className="block text-xs font-medium text-muted-foreground">Vacancies</label>
              <input id="req-cnt" type="number" min={1} value={reqForm.vacancyCount} onChange={(e) => setReqForm((f) => ({ ...f, vacancyCount: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm tabular-nums" />
            </div>
            <div>
              <label htmlFor="req-type" className="block text-xs font-medium text-muted-foreground">Type</label>
              <select id="req-type" value={reqForm.employmentType} onChange={(e) => setReqForm((f) => ({ ...f, employmentType: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm">
                <option value="FULL_TIME">Full-time</option>
                <option value="CONTRACTUAL">Contractual</option>
                <option value="INTERNSHIP">Internship</option>
              </select>
            </div>
            <div>
              <label htmlFor="req-mode" className="block text-xs font-medium text-muted-foreground">Work mode</label>
              <select id="req-mode" value={reqForm.workMode} onChange={(e) => setReqForm((f) => ({ ...f, workMode: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm">
                <option value="HYBRID">Hybrid</option>
                <option value="ON_SITE">On-site</option>
                <option value="REMOTE">Remote</option>
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="req-just" className="block text-xs font-medium text-muted-foreground">Justification</label>
            <textarea id="req-just" rows={2} required value={reqForm.justification} onChange={(e) => setReqForm((f) => ({ ...f, justification: e.target.value }))} className="mt-1 w-full rounded-lg border border-border bg-background p-2.5 text-sm" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowReqModal(false)} className="h-8 rounded-lg border border-border px-3 text-xs">Cancel</button>
            <button type="submit" disabled={busy} className="h-8 rounded-lg bg-foreground px-3 text-xs font-medium text-background">Submit requisition</button>
          </div>
        </form>
      </NativeModalDialog>

      {/* Probation Review Modal */}
      <NativeModalDialog open={Boolean(probationTarget)} onClose={() => setProbationTarget(null)} title={`Probation review: ${probationTarget?.employee?.fullName || ''}`}>
        <form onSubmit={handleSubmitProbation} className="space-y-3">
          <div>
            <label htmlFor="prb-out" className="block text-xs font-medium text-muted-foreground">Recommendation</label>
            <select id="prb-out" value={probationForm.outcome} onChange={(e) => setProbationForm((f) => ({ ...f, outcome: e.target.value as any }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm">
              <option value="CONFIRM">Confirm employment</option>
              <option value="EXTEND">Extend probation</option>
              <option value="TERMINATE">Do not confirm</option>
            </select>
          </div>
          {probationForm.outcome === 'EXTEND' && (
            <div>
              <label htmlFor="prb-ext" className="block text-xs font-medium text-muted-foreground">Extension days</label>
              <input id="prb-ext" type="number" min={7} value={probationForm.extensionDays} onChange={(e) => setProbationForm((f) => ({ ...f, extensionDays: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm tabular-nums" />
            </div>
          )}
          <div>
            <label htmlFor="prb-notes" className="block text-xs font-medium text-muted-foreground">Assessment notes</label>
            <textarea id="prb-notes" rows={3} required value={probationForm.notes} onChange={(e) => setProbationForm((f) => ({ ...f, notes: e.target.value }))} className="mt-1 w-full rounded-lg border border-border bg-background p-2.5 text-sm" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setProbationTarget(null)} className="h-8 rounded-lg border border-border px-3 text-xs">Cancel</button>
            <button type="submit" disabled={busy} className="h-8 rounded-lg bg-foreground px-3 text-xs font-medium text-background">Submit review</button>
          </div>
        </form>
      </NativeModalDialog>
    </HrmsShell>
  );
}
