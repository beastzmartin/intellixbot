'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { FileCheck2, KeyRound, Plus, Repeat, Wallet } from 'lucide-react';
import { HrmsShell } from '@/components/hrms/HrmsShell';
import { LifecycleStatusBadge, LifecycleSubNav } from '@/components/hrms/LifecycleSubNav';
import { NativeModalDialog } from '@/components/hrms/PayrollSubNav';
import { hrmsApi } from '@/lib/api/hrms.api';
import { hrmsLifecycleApi } from '@/lib/api/hrms-lifecycle.api';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

export default function HrmsOffboardingPage() {
  const { user } = useAuth();
  const { activeWorkspaceId: wsId, hasPermission } = useWorkspace();
  const canManage = hasPermission('hrms.offboarding.manage');
  const canPayroll = hasPermission('hrms.payroll.prepare') || hasPermission('hrms.payroll.approve');

  const [cases, setCases] = useState<any[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showInitModal, setShowInitModal] = useState(false);
  const [exitInterviewCase, setExitInterviewCase] = useState<any | null>(null);
  const [reassignCase, setReassignCase] = useState<any | null>(null);

  const [initForm, setInitForm] = useState({ employeeId: '', separationType: 'RESIGNATION', noticePeriodDays: '30', reasonCategory: 'CAREER_GROWTH', reasonDetails: '' });
  const [interviewForm, setInterviewForm] = useState({ primaryReason: '', managerSupportRating: '4', wouldRecommend: 'YES', feedback: '' });
  const [targetUserId, setTargetUserId] = useState('');

  const load = useCallback(async () => {
    if (!wsId) return;
    setLoading(true);
    setError(null);
    try {
      const [cRes, eRes] = await Promise.all([
        hrmsLifecycleApi.listOffboarding(wsId),
        hrmsApi.listEmployees(wsId, { pageSize: 100 }).catch(() => ({ items: [] })),
      ]);
      setCases(cRes?.items || []);
      setEmployees((eRes as any)?.items || []);
    } catch (e: any) {
      setError(e?.message || 'Failed to load offboarding cases.');
    } finally {
      setLoading(false);
    }
  }, [wsId]);

  useEffect(() => {
    void load();
  }, [load]);

  const activeMembersWithLogin = employees.filter((e) => Boolean(e.userId));

  return (
    <HrmsShell
      title="Employee Offboarding & Exit"
      subtitle="Manage resignations, notice periods, clearances, asset recovery, task handover, access revocation, F&F payroll, and exit letters."
      actions={
        <button type="button" onClick={() => setShowInitModal(true)} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-foreground px-3 text-xs font-medium text-background">
          <Plus className="h-3.5 w-3.5" /> Submit resignation / exit
        </button>
      }
    >
      <div className="space-y-4">
        <LifecycleSubNav />

        {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>}
        {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{notice}</div>}

        {loading ? (
          <div className="rounded-xl border border-border bg-card p-8 text-center text-xs text-muted-foreground">Loading offboarding cases...</div>
        ) : cases.length === 0 ? (
          <div className="rounded-xl border border-border bg-card p-8 text-center text-xs text-muted-foreground">No offboarding cases active.</div>
        ) : (
          <div className="space-y-4">
            {cases.map((c) => (
              <article key={c.id} className="rounded-xl border border-border bg-card p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] text-muted-foreground">{c.caseNumber}</span>
                      <h3 className="text-sm font-semibold">{c.employee?.fullName} ({c.employee?.employeeCode})</h3>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      {c.separationType} · Notice {c.noticePeriodDays}d · LWD {String(c.approvedLastWorkingDate || c.requestedLastWorkingDate).slice(0, 10)}
                      {c.retentionUntilDate ? ` · History retained until ${String(c.retentionUntilDate).slice(0, 10)}` : ''}
                    </p>
                  </div>
                  <LifecycleStatusBadge status={c.status} />
                </div>

                {/* Clearance checklist */}
                <div className="divide-y divide-border rounded-lg border border-border">
                  {(c.clearanceItems || []).map((item: any) => (
                    <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                      <div>
                        <span className="mr-2 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium">{item.departmentType}</span>
                        <span className={item.status === 'CLEARED' ? 'line-through text-muted-foreground' : 'font-medium'}>{item.title}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <LifecycleStatusBadge status={item.status} />
                        {canManage && item.status === 'PENDING' && (
                          <button
                            type="button"
                            onClick={() => void hrmsLifecycleApi.updateClearance(wsId!, item.id, { status: 'CLEARED' }).then(load)}
                            className="rounded border border-border px-2 py-0.5 text-[11px] hover:bg-surface-hover"
                          >
                            Mark cleared
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Workflow actions */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {!c.exitInterviewCompletedAt && (
                    <button type="button" onClick={() => setExitInterviewCase(c)} className="rounded border border-border px-2.5 py-1 text-[11px] hover:bg-surface-hover">
                      Complete exit interview
                    </button>
                  )}
                  {canManage && c.status === 'PENDING_APPROVAL' && (
                    <>
                      {(!user?.id || (c.initiatedById !== user.id && c.employee?.userId !== user.id)) ? (
                        <>
                          <button type="button" onClick={() => void hrmsLifecycleApi.decideOffboarding(wsId!, c.id, { decision: 'APPROVE' }).then(load).catch((e: any) => setError(e?.message || 'Failed to approve exit.'))} className="rounded border border-emerald-300 px-2.5 py-1 text-[11px] text-emerald-700 hover:bg-emerald-50">
                            Approve exit
                          </button>
                          <button type="button" onClick={() => void hrmsLifecycleApi.decideOffboarding(wsId!, c.id, { decision: 'REJECT' }).then(load).catch((e: any) => setError(e?.message || 'Failed to reject exit.'))} className="rounded border border-rose-300 px-2.5 py-1 text-[11px] text-rose-700 hover:bg-rose-50">
                            Reject
                          </button>
                        </>
                      ) : (
                        <span className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] text-amber-800">
                          Awaiting independent checker
                        </span>
                      )}
                      <button type="button" onClick={() => void hrmsLifecycleApi.decideOffboarding(wsId!, c.id, { decision: 'WITHDRAW' }).then(load).catch((e: any) => setError(e?.message || 'Failed to withdraw exit.'))} className="rounded border border-border px-2.5 py-1 text-[11px]">
                        Withdraw
                      </button>
                    </>
                  )}
                  {canManage && c.employee?.userId && (
                    <button type="button" onClick={() => setReassignCase(c)} className="inline-flex items-center gap-1 rounded border border-border px-2.5 py-1 text-[11px] hover:bg-surface-hover">
                      <Repeat className="h-3 w-3" /> Reassign tasks ({c.tasksReassignedCount})
                    </button>
                  )}
                  {canManage && canPayroll && !c.fnfPayrollRunId && ['CLEARANCE_IN_PROGRESS', 'READY_FOR_FNF', 'NOTICE_PERIOD', 'COMPLETED'].includes(c.status) && (
                    <button
                      type="button"
                      onClick={() =>
                        void hrmsLifecycleApi
                          .initiateFnf(wsId!, c.id, { periodKey: String(c.approvedLastWorkingDate || c.requestedLastWorkingDate).slice(0, 7) })
                          .then(() => { setNotice('Full-and-Final payroll run initiated.'); return load(); })
                          .catch((e: any) => setError(e?.message || 'Failed to initiate F&F payroll.'))
                      }
                      className="inline-flex items-center gap-1 rounded border border-border px-2.5 py-1 text-[11px] hover:bg-surface-hover"
                    >
                      <Wallet className="h-3 w-3" /> Initiate F&F payroll
                    </button>
                  )}
                  {canManage && (
                    <button
                      type="button"
                      onClick={() =>
                        void hrmsLifecycleApi
                          .generateExitLetters(wsId!, c.id)
                          .then(() => { setNotice('Relieving letter and experience certificate saved to HRMS Documents.'); return load(); })
                          .catch((e: any) => setError(e?.message || 'Failed to generate letters.'))
                      }
                      className="inline-flex items-center gap-1 rounded border border-border px-2.5 py-1 text-[11px] hover:bg-surface-hover"
                    >
                      <FileCheck2 className="h-3 w-3" /> {c.relievingLetterDocId ? 'Regenerate exit letters' : 'Generate relieving & experience PDFs'}
                    </button>
                  )}
                  {canManage && ['CLEARANCE_IN_PROGRESS', 'READY_FOR_FNF', 'NOTICE_PERIOD'].includes(c.status) && (
                    <button
                      type="button"
                      onClick={() =>
                        void hrmsLifecycleApi
                          .revokeAccess(wsId!, c.id)
                          .then(() => { setNotice('Workspace access revoked and exit completed.'); return load(); })
                          .catch((e: any) => setError(e?.message || 'Cannot revoke access yet.'))
                      }
                      className="inline-flex items-center gap-1 rounded bg-foreground px-2.5 py-1 text-[11px] text-background"
                    >
                      <KeyRound className="h-3 w-3" /> Revoke access & finalize exit
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}

        <NativeModalDialog open={showInitModal} onClose={() => setShowInitModal(false)} title="Submit Resignation or Initiate Offboarding">
          <form onSubmit={(e) => { e.preventDefault(); void hrmsLifecycleApi.initiateOffboarding(wsId!, { employeeId: initForm.employeeId || undefined, separationType: initForm.separationType, noticePeriodDays: Number(initForm.noticePeriodDays) || 30, reasonCategory: initForm.reasonCategory, reasonDetails: initForm.reasonDetails }).then(() => { setShowInitModal(false); setNotice('Offboarding case initiated.'); return load(); }).catch((err: any) => setError(err?.message || 'Failed to initiate offboarding.')); }} className="space-y-3 text-xs">
            {canManage && (
              <select value={initForm.employeeId} onChange={(e) => setInitForm({ ...initForm, employeeId: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3">
                <option value="">Myself</option>
                {employees.map((e) => <option key={e.id} value={e.id}>{e.fullName} ({e.employeeCode})</option>)}
              </select>
            )}
            <div className="grid grid-cols-2 gap-2">
              <select value={initForm.separationType} onChange={(e) => setInitForm({ ...initForm, separationType: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3">
                <option value="RESIGNATION">Resignation</option><option value="END_OF_CONTRACT">End of contract</option><option value="RETIREMENT">Retirement</option>{canManage && <option value="TERMINATION">Termination</option>}
              </select>
              <input type="number" min={0} placeholder="Notice days" value={initForm.noticePeriodDays} onChange={(e) => setInitForm({ ...initForm, noticePeriodDays: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3" />
            </div>
            <textarea rows={3} placeholder="Reason & handover summary" value={initForm.reasonDetails} onChange={(e) => setInitForm({ ...initForm, reasonDetails: e.target.value })} className="w-full rounded-lg border border-border bg-card p-2.5" />
            <button type="submit" className="h-9 w-full rounded-lg bg-foreground font-medium text-background">Submit offboarding</button>
          </form>
        </NativeModalDialog>

        <NativeModalDialog open={Boolean(exitInterviewCase)} onClose={() => setExitInterviewCase(null)} title="Exit Interview Form">
          <form onSubmit={(e) => { e.preventDefault(); if (!exitInterviewCase) return; void hrmsLifecycleApi.submitExitInterview(wsId!, exitInterviewCase.id, interviewForm).then(() => { setExitInterviewCase(null); setNotice('Exit interview recorded.'); return load(); }); }} className="space-y-3 text-xs">
            <input required placeholder="Primary reason for leaving" value={interviewForm.primaryReason} onChange={(e) => setInterviewForm({ ...interviewForm, primaryReason: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3" />
            <div className="grid grid-cols-2 gap-2">
              <select value={interviewForm.managerSupportRating} onChange={(e) => setInterviewForm({ ...interviewForm, managerSupportRating: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3">
                <option value="5">Manager support: 5/5</option><option value="4">4/5</option><option value="3">3/5</option><option value="2">2/5</option><option value="1">1/5</option>
              </select>
              <select value={interviewForm.wouldRecommend} onChange={(e) => setInterviewForm({ ...interviewForm, wouldRecommend: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3">
                <option value="YES">Would recommend: Yes</option><option value="NO">No</option>
              </select>
            </div>
            <textarea rows={3} placeholder="Constructive feedback for leadership" value={interviewForm.feedback} onChange={(e) => setInterviewForm({ ...interviewForm, feedback: e.target.value })} className="w-full rounded-lg border border-border bg-card p-2.5" />
            <button type="submit" className="h-9 w-full rounded-lg bg-foreground font-medium text-background">Submit exit interview</button>
          </form>
        </NativeModalDialog>

        <NativeModalDialog open={Boolean(reassignCase)} onClose={() => setReassignCase(null)} title="Reassign Open Tasks">
          <form onSubmit={(e) => { e.preventDefault(); if (!reassignCase || !targetUserId) return; void hrmsLifecycleApi.reassignTasks(wsId!, reassignCase.id, targetUserId).then((r) => { setReassignCase(null); setNotice(`Reassigned ${r.reassignedCount} open task(s).`); return load(); }).catch((err: any) => setError(err?.message || 'Task reassignment failed.')); }} className="space-y-3 text-xs">
            <select required value={targetUserId} onChange={(e) => setTargetUserId(e.target.value)} className="h-9 w-full rounded-lg border border-border bg-card px-3">
              <option value="">Select replacement workspace member</option>
              {activeMembersWithLogin.map((e) => <option key={e.id} value={e.userId}>{e.fullName} ({e.employeeCode})</option>)}
            </select>
            <button type="submit" className="h-9 w-full rounded-lg bg-foreground font-medium text-background">Transfer open tasks</button>
          </form>
        </NativeModalDialog>
      </div>
    </HrmsShell>
  );
}
