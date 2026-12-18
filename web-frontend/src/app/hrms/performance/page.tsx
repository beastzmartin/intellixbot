'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Award, BarChart3, CheckCircle2, Plus, Target } from 'lucide-react';
import { HrmsShell } from '@/components/hrms/HrmsShell';
import { LifecycleStatusBadge, LifecycleSubNav, SectionTabBar } from '@/components/hrms/LifecycleSubNav';
import { NativeModalDialog } from '@/components/hrms/PayrollSubNav';
import { hrmsApi } from '@/lib/api/hrms.api';
import { hrmsLifecycleApi } from '@/lib/api/hrms-lifecycle.api';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

export default function HrmsPerformancePage() {
  const { user } = useAuth();
  const { activeWorkspaceId: wsId, hasPermission } = useWorkspace();
  const canManage = hasPermission('hrms.performance.manage');

  const [tab, setTab] = useState<'reviews' | 'goals' | 'cycles' | 'pips'>('reviews');
  const [cycles, setCycles] = useState<any[]>([]);
  const [goals, setGoals] = useState<any[]>([]);
  const [reviews, setReviews] = useState<any[]>([]);
  const [pips, setPips] = useState<any[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [activeReview, setActiveReview] = useState<any | null>(null);
  const [taskInsights, setTaskInsights] = useState<any | null>(null);
  const [showGoalModal, setShowGoalModal] = useState(false);
  const [showCycleModal, setShowCycleModal] = useState(false);
  const [showPipModal, setShowPipModal] = useState(false);

  const [goalForm, setGoalForm] = useState({ employeeId: '', goalType: 'OKR', title: '', weightPct: '25', progressPct: '0', dueDate: '' });
  const [cycleForm, setCycleForm] = useState({ code: '', name: '', cycleType: 'QUARTERLY', periodStart: new Date().toISOString().slice(0, 10), periodEnd: new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10) });
  const [pipForm, setPipForm] = useState({ employeeId: '', title: '', reason: '', startDate: new Date().toISOString().slice(0, 10), endDate: new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10), objective: '' });
  const [selfSummary, setSelfSummary] = useState('');
  const [mgrRating, setMgrRating] = useState('4');
  const [mgrSummary, setMgrSummary] = useState('');
  const [recType, setRecType] = useState<'PROMOTION' | 'INCREMENT' | 'PROMOTION_AND_INCREMENT' | 'ROLE_CHANGE' | 'PIP'>('INCREMENT');
  const [recJustification, setRecJustification] = useState('');

  const load = useCallback(async () => {
    if (!wsId) return;
    setLoading(true);
    setError(null);
    try {
      const [cRes, gRes, rRes, pRes, eRes] = await Promise.all([
        hrmsLifecycleApi.listCycles(wsId),
        hrmsLifecycleApi.listGoals(wsId),
        hrmsLifecycleApi.listReviews(wsId),
        hrmsLifecycleApi.listPips(wsId),
        hrmsApi.listEmployees(wsId, { pageSize: 100 }).catch(() => ({ items: [] })),
      ]);
      setCycles(cRes || []);
      setGoals(gRes || []);
      setReviews(rRes || []);
      setPips(pRes || []);
      setEmployees((eRes as any)?.items || []);
    } catch (e: any) {
      setError(e?.message || 'Failed to load performance data.');
    } finally {
      setLoading(false);
    }
  }, [wsId]);

  useEffect(() => {
    void load();
  }, [load]);

  const openReviewDetail = async (rev: any) => {
    setActiveReview(rev);
    setTaskInsights(null);
    if (wsId && rev.employeeId) {
      hrmsLifecycleApi.getTaskInsights(wsId, rev.employeeId).then(setTaskInsights).catch(() => null);
    }
  };

  return (
    <HrmsShell
      title="Performance Management"
      subtitle="OKRs, KPIs, weighted review cycles, 360-degree peer feedback, PIPs, and human-reviewed appraisal recommendations."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setShowGoalModal(true)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium hover:bg-surface-hover">
            <Target className="h-3.5 w-3.5" /> Add goal / OKR
          </button>
          {canManage && (
            <>
              <button type="button" onClick={() => setShowPipModal(true)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium hover:bg-surface-hover">
                New PIP
              </button>
              <button type="button" onClick={() => setShowCycleModal(true)} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-foreground px-3 text-xs font-medium text-background">
                <Plus className="h-3.5 w-3.5" /> New review cycle
              </button>
            </>
          )}
        </div>
      }
    >
      <div className="space-y-4">
        <LifecycleSubNav />

        {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>}
        {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{notice}</div>}

        <SectionTabBar
          label="Performance sections"
          active={tab}
          onSelect={setTab}
          tabs={[
            { id: 'reviews', label: 'Appraisals & 360 reviews', count: reviews.length },
            { id: 'goals', label: 'Goals & OKRs', count: goals.length },
            { id: 'cycles', label: 'Review cycles', count: cycles.length },
            { id: 'pips', label: 'Improvement plans (PIP)', count: pips.length },
          ]}
        />

        {tab === 'reviews' && (
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/30 text-[11px] text-muted-foreground">
                <tr>
                  <th className="px-3 py-2.5">Employee</th>
                  <th className="px-3 py-2.5">Cycle</th>
                  <th className="px-3 py-2.5">Rating</th>
                  <th className="px-3 py-2.5">Recommendation</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {loading ? (
                  <tr><td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">Loading reviews...</td></tr>
                ) : reviews.length === 0 ? (
                  <tr><td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">No reviews launched yet.</td></tr>
                ) : (
                  reviews.map((rev) => (
                    <tr key={rev.id} className="hover:bg-muted/20">
                      <td className="px-3 py-2.5 font-medium">{rev.employee?.fullName} ({rev.employee?.employeeCode})</td>
                      <td className="px-3 py-2.5 text-muted-foreground">{rev.cycle?.name}</td>
                      <td className="px-3 py-2.5 tabular-nums font-semibold">{rev.finalRating ? `${Number(rev.finalRating).toFixed(2)} / 5` : '—'}</td>
                      <td className="px-3 py-2.5">
                        {rev.recommendationType !== 'NONE' ? (
                          <span className="inline-flex items-center gap-1"><Award className="h-3.5 w-3.5" /> {rev.recommendationType} ({rev.recommendationStatus})</span>
                        ) : '—'}
                      </td>
                      <td className="px-3 py-2.5"><LifecycleStatusBadge status={rev.status} /></td>
                      <td className="px-3 py-2.5 text-right">
                        <button type="button" onClick={() => void openReviewDetail(rev)} className="rounded border border-border px-2.5 py-1 text-[11px] hover:bg-surface-hover">
                          Open review
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'goals' && (
          <div className="grid gap-3 sm:grid-cols-2">
            {goals.length === 0 ? (
              <div className="col-span-2 rounded-xl border border-border bg-card p-8 text-center text-xs text-muted-foreground">No goals or OKRs defined yet.</div>
            ) : (
              goals.map((g) => (
                <div key={g.id} className="rounded-xl border border-border bg-card p-4 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium">{g.goalType}</span>
                      <h3 className="mt-1 font-semibold">{g.title}</h3>
                      <p className="text-[11px] text-muted-foreground">{g.employee?.fullName} · Weight {Number(g.weightPct)}%</p>
                    </div>
                    <LifecycleStatusBadge status={g.status} />
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div className="h-full bg-foreground" style={{ width: `${Number(g.progressPct)}%` }} />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>Progress: {Number(g.progressPct)}%</span>
                    <button
                      type="button"
                      onClick={() => void hrmsLifecycleApi.upsertGoal(wsId!, { id: g.id, employeeId: g.employeeId, title: g.title, progressPct: Math.min(100, Number(g.progressPct) + 25) }).then(load)}
                      className="rounded border border-border px-2 py-0.5 hover:bg-surface-hover"
                    >
                      +25% progress
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'cycles' && (
          <div className="grid gap-3 sm:grid-cols-2">
            {cycles.map((c) => (
              <div key={c.id} className="rounded-xl border border-border bg-card p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-semibold">{c.name}</h3>
                    <p className="text-[11px] text-muted-foreground">{c.code} · {c.cycleType} · {String(c.periodStart).slice(0, 10)} → {String(c.periodEnd).slice(0, 10)}</p>
                  </div>
                  <LifecycleStatusBadge status={c.status} />
                </div>
                <div className="flex items-center justify-between pt-1">
                  <span className="text-muted-foreground">{c._count?.reviews ?? 0} reviews · {c.enable360PeerFeedback ? '360 enabled' : 'Manager only'}</span>
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => void hrmsLifecycleApi.launchCycle(wsId!, c.id).then((r) => { setNotice(`Launched ${r.createdCount} review(s).`); return load(); })}
                      className="rounded bg-foreground px-2.5 py-1 text-[11px] text-background"
                    >
                      Launch reviews
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'pips' && (
          <div className="space-y-3">
            {pips.length === 0 ? (
              <div className="rounded-xl border border-border bg-card p-8 text-center text-xs text-muted-foreground">No active Performance Improvement Plans.</div>
            ) : (
              pips.map((pip) => (
                <div key={pip.id} className="rounded-xl border border-border bg-card p-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="font-semibold">{pip.title} — {pip.employee?.fullName}</h3>
                      <p className="text-[11px] text-muted-foreground">{String(pip.startDate).slice(0, 10)} → {String(pip.endDate).slice(0, 10)}</p>
                    </div>
                    <LifecycleStatusBadge status={pip.status} />
                  </div>
                  <p className="text-muted-foreground">{pip.reason}</p>
                </div>
              ))
            )}
          </div>
        )}

        {/* Review Evaluation Modal */}
        <NativeModalDialog open={Boolean(activeReview)} onClose={() => setActiveReview(null)} title={`Performance Review — ${activeReview?.employee?.fullName || ''}`}>
          {activeReview && (
            <div className="space-y-4 text-xs">
              {taskInsights && (
                <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-1">
                  <div className="flex items-center gap-1.5 font-semibold"><BarChart3 className="h-3.5 w-3.5" /> Advisory Task Context</div>
                  {taskInsights.available ? (
                    <p className="tabular-nums">
                      Assigned: {taskInsights.metrics.totalAssigned} · Completed: {taskInsights.metrics.completedCount} · On-time: {taskInsights.metrics.completedOnTimeCount} · Overdue open: {taskInsights.metrics.overdueOpenCount}
                    </p>
                  ) : (
                    <p className="text-muted-foreground">Tasks insights unavailable (Tasks module not subscribed or employee has no login).</p>
                  )}
                  <p className="text-[11px] text-muted-foreground">{taskInsights.disclaimer}</p>
                </div>
              )}

              <div className="space-y-2 rounded-lg border border-border p-3">
                <h4 className="font-semibold">Self-Assessment</h4>
                <textarea rows={2} placeholder="Summarize your outcomes & achievements" value={selfSummary} onChange={(e) => setSelfSummary(e.target.value)} className="w-full rounded border border-border bg-card p-2" />
                <button
                  type="button"
                  onClick={() =>
                    void hrmsLifecycleApi
                      .submitSelfAssessment(wsId!, activeReview.id, { criteriaScores: { DELIVERY: 4, QUALITY: 4, COLLABORATION: 4, GROWTH: 4 }, summary: selfSummary || 'Completed review goals.' })
                      .then(() => { setNotice('Self-assessment submitted.'); setActiveReview(null); return load(); })
                  }
                  className="rounded border border-border px-3 py-1 font-medium hover:bg-surface-hover"
                >
                  Submit self-assessment
                </button>
              </div>

              <div className="space-y-2 rounded-lg border border-border p-3">
                <h4 className="font-semibold">Manager Assessment & Publish</h4>
                <div className="flex gap-2">
                  <input type="number" min={1} max={5} step="0.1" value={mgrRating} onChange={(e) => setMgrRating(e.target.value)} className="h-8 w-24 rounded border border-border bg-card px-2" />
                  <input placeholder="Manager evaluation & development plan" value={mgrSummary} onChange={(e) => setMgrSummary(e.target.value)} className="h-8 flex-1 rounded border border-border bg-card px-2" />
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void hrmsLifecycleApi
                      .submitManagerAssessment(wsId!, activeReview.id, {
                        criteriaScores: { DELIVERY: Number(mgrRating), QUALITY: Number(mgrRating), COLLABORATION: Number(mgrRating), GROWTH: Number(mgrRating) },
                        finalRating: Number(mgrRating) || 4,
                        summary: mgrSummary || 'Solid delivery across cycle targets.',
                        publishNow: true,
                      })
                      .then(() => { setNotice('Review published.'); setActiveReview(null); return load(); })
                  }
                  className="rounded bg-foreground px-3 py-1 font-medium text-background"
                >
                  Submit & publish review
                </button>
              </div>

              {canManage && (
                <div className="space-y-2 rounded-lg border border-border p-3">
                  <h4 className="font-semibold">Promotion / Increment Recommendation</h4>
                  <div className="flex gap-2">
                    <select value={recType} onChange={(e) => setRecType(e.target.value as any)} className="h-8 rounded border border-border bg-card px-2">
                      <option value="INCREMENT">Increment</option>
                      <option value="PROMOTION">Promotion</option>
                      <option value="PROMOTION_AND_INCREMENT">Promotion + Increment</option>
                      <option value="ROLE_CHANGE">Role change</option>
                    </select>
                    <input placeholder="Justification" value={recJustification} onChange={(e) => setRecJustification(e.target.value)} className="h-8 flex-1 rounded border border-border bg-card px-2" />
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void hrmsLifecycleApi
                        .submitRecommendation(wsId!, activeReview.id, { recommendationType: recType, justification: recJustification || 'Strong sustained performance.' })
                        .then(() => { setNotice('Recommendation routed for approval.'); setActiveReview(null); return load(); })
                        .catch((e: any) => setError(e?.message || 'Unable to submit recommendation.'))
                    }
                    className="inline-flex items-center gap-1 rounded border border-border px-3 py-1 font-medium hover:bg-surface-hover"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Submit for approval
                  </button>
                  {activeReview.recommendationStatus === 'PENDING_APPROVAL' && (
                    <div className="flex items-center justify-between border-t border-border pt-2">
                      <span className="text-[11px] text-muted-foreground">Pending approval ({activeReview.recommendationType})</span>
                      {user?.id && (activeReview.recommendationPayloadJson?.proposedById === user.id || activeReview.employee?.userId === user.id) ? (
                        <span className="text-[11px] text-muted-foreground">Independent reviewer required</span>
                      ) : (
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              void hrmsLifecycleApi
                                .decideRecommendation(wsId!, activeReview.id, {
                                  decision: 'APPROVED',
                                  expectedCycleVersion: activeReview.recommendationPayloadJson?.cycleVersion,
                                  expectedReviewHash: activeReview.recommendationPayloadJson?.reviewPayloadHash,
                                })
                                .then(() => { setNotice('Recommendation approved.'); setActiveReview(null); return load(); })
                                .catch((e: any) => setError(e?.message || 'Unable to approve recommendation.'))
                            }
                            className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-700"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void hrmsLifecycleApi
                                .decideRecommendation(wsId!, activeReview.id, { decision: 'REJECTED' })
                                .then(() => { setNotice('Recommendation rejected.'); setActiveReview(null); return load(); })
                                .catch((e: any) => setError(e?.message || 'Unable to reject recommendation.'))
                            }
                            className="rounded border border-border px-2.5 py-1 text-[11px] text-destructive hover:bg-surface-hover"
                          >
                            Reject
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </NativeModalDialog>

        <NativeModalDialog open={showGoalModal} onClose={() => setShowGoalModal(false)} title="Create Goal / OKR">
          <form onSubmit={(e) => { e.preventDefault(); void hrmsLifecycleApi.upsertGoal(wsId!, { ...goalForm, employeeId: goalForm.employeeId || undefined, weightPct: Number(goalForm.weightPct) || 0, progressPct: Number(goalForm.progressPct) || 0 }).then(() => { setShowGoalModal(false); return load(); }); }} className="space-y-3 text-xs">
            <select value={goalForm.employeeId} onChange={(e) => setGoalForm({ ...goalForm, employeeId: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3">
              <option value="">Myself</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.fullName} ({e.employeeCode})</option>)}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <select value={goalForm.goalType} onChange={(e) => setGoalForm({ ...goalForm, goalType: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3">
                <option value="OKR">OKR</option><option value="KPI">KPI</option><option value="KRA">KRA</option><option value="DEVELOPMENT">Development</option>
              </select>
              <input type="number" placeholder="Weight %" value={goalForm.weightPct} onChange={(e) => setGoalForm({ ...goalForm, weightPct: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3" />
            </div>
            <input required placeholder="Goal title" value={goalForm.title} onChange={(e) => setGoalForm({ ...goalForm, title: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3" />
            <button type="submit" className="h-9 w-full rounded-lg bg-foreground font-medium text-background">Save goal</button>
          </form>
        </NativeModalDialog>

        <NativeModalDialog open={showCycleModal} onClose={() => setShowCycleModal(false)} title="Create Performance Review Cycle">
          <form onSubmit={(e) => { e.preventDefault(); void hrmsLifecycleApi.upsertCycle(wsId!, cycleForm).then(() => { setShowCycleModal(false); return load(); }); }} className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <input required placeholder="Code (e.g. FY26-Q4)" value={cycleForm.code} onChange={(e) => setCycleForm({ ...cycleForm, code: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3" />
              <select value={cycleForm.cycleType} onChange={(e) => setCycleForm({ ...cycleForm, cycleType: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3">
                <option value="MONTHLY">Monthly</option><option value="QUARTERLY">Quarterly</option><option value="ANNUAL">Annual</option>
              </select>
            </div>
            <input required placeholder="Cycle name" value={cycleForm.name} onChange={(e) => setCycleForm({ ...cycleForm, name: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3" />
            <div className="grid grid-cols-2 gap-2">
              <input type="date" value={cycleForm.periodStart} onChange={(e) => setCycleForm({ ...cycleForm, periodStart: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3" />
              <input type="date" value={cycleForm.periodEnd} onChange={(e) => setCycleForm({ ...cycleForm, periodEnd: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3" />
            </div>
            <button type="submit" className="h-9 w-full rounded-lg bg-foreground font-medium text-background">Create cycle</button>
          </form>
        </NativeModalDialog>

        <NativeModalDialog open={showPipModal} onClose={() => setShowPipModal(false)} title="Create Performance Improvement Plan">
          <form onSubmit={(e) => { e.preventDefault(); void hrmsLifecycleApi.createPip(wsId!, { employeeId: pipForm.employeeId, title: pipForm.title, reason: pipForm.reason, startDate: pipForm.startDate, endDate: pipForm.endDate, objectivesJson: [{ title: pipForm.objective || 'Meet role expectations', target: '100%' }] }).then(() => { setShowPipModal(false); return load(); }); }} className="space-y-3 text-xs">
            <select required value={pipForm.employeeId} onChange={(e) => setPipForm({ ...pipForm, employeeId: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3">
              <option value="">Select employee</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.fullName} ({e.employeeCode})</option>)}
            </select>
            <input required placeholder="PIP title" value={pipForm.title} onChange={(e) => setPipForm({ ...pipForm, title: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3" />
            <textarea required rows={3} placeholder="Reason & coaching expectations" value={pipForm.reason} onChange={(e) => setPipForm({ ...pipForm, reason: e.target.value })} className="w-full rounded-lg border border-border bg-card p-2.5" />
            <input placeholder="Primary objective" value={pipForm.objective} onChange={(e) => setPipForm({ ...pipForm, objective: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3" />
            <button type="submit" className="h-9 w-full rounded-lg bg-foreground font-medium text-background">Create PIP</button>
          </form>
        </NativeModalDialog>
      </div>
    </HrmsShell>
  );
}
