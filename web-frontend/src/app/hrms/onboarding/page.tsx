'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ClipboardList, Link2, Plus, ShieldCheck } from 'lucide-react';
import { HrmsShell } from '@/components/hrms/HrmsShell';
import { LifecycleStatusBadge, LifecycleSubNav, SectionTabBar } from '@/components/hrms/LifecycleSubNav';
import { NativeModalDialog } from '@/components/hrms/PayrollSubNav';
import { hrmsApi } from '@/lib/api/hrms.api';
import { hrmsLifecycleApi } from '@/lib/api/hrms-lifecycle.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

export default function HrmsOnboardingPage() {
  const { activeWorkspaceId: wsId, hasPermission } = useWorkspace();
  const canManage = hasPermission('hrms.onboarding.manage');

  const [tab, setTab] = useState<'plans' | 'probation' | 'templates'>('plans');
  const [plans, setPlans] = useState<any[]>([]);
  const [tasksSubscribed, setTasksSubscribed] = useState(false);
  const [templates, setTemplates] = useState<any[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showStartModal, setShowStartModal] = useState(false);
  const [showTemplateModal, setShowTemplateModal] = useState(false);
  const [probationPlan, setProbationPlan] = useState<any | null>(null);

  const [startForm, setStartForm] = useState({ employeeId: '', templateId: '', startDate: new Date().toISOString().slice(0, 10), syncWorkspaceTasks: true });
  const [tplForm, setTplForm] = useState({ code: '', name: '', scopeType: 'WORKSPACE', itemsText: 'Collect ID & bank docs | PRE_JOINING | EMPLOYEE\nProvision laptop & accounts | PRE_JOINING | IT\nHR induction & policy ack | DAY_ONE | HR\nManager 30-60-90 goals | FIRST_WEEK | MANAGER' });
  const [probForm, setProbForm] = useState({ decision: 'CONFIRM' as 'CONFIRM' | 'EXTEND' | 'TERMINATE', extendedUntilDate: '', evaluationNotes: '' });

  const load = useCallback(async () => {
    if (!wsId) return;
    setLoading(true);
    setError(null);
    try {
      const [pRes, tRes, eRes] = await Promise.all([
        hrmsLifecycleApi.listOnboardingPlans(wsId),
        hrmsLifecycleApi.listOnboardingTemplates(wsId),
        hrmsApi.listEmployees(wsId, { pageSize: 100 }).catch(() => ({ items: [] })),
      ]);
      setPlans(pRes?.items || []);
      setTasksSubscribed(Boolean(pRes?.tasksModuleSubscribed));
      setTemplates(tRes || []);
      setEmployees((eRes as any)?.items || []);
    } catch (e: any) {
      setError(e?.message || 'Failed to load onboarding data.');
    } finally {
      setLoading(false);
    }
  }, [wsId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleToggleTask = async (task: any) => {
    if (!wsId) return;
    const next = task.status === 'COMPLETED' ? 'PENDING' : 'COMPLETED';
    try {
      await hrmsLifecycleApi.updateOnboardingTask(wsId, task.id, { status: next });
      await load();
    } catch (e: any) {
      setError(e?.message || 'Failed to update checklist item.');
    }
  };

  const handleStartPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsId) return;
    try {
      await hrmsLifecycleApi.startOnboardingPlan(wsId, {
        employeeId: startForm.employeeId,
        templateId: startForm.templateId || undefined,
        startDate: startForm.startDate,
        syncWorkspaceTasks: startForm.syncWorkspaceTasks,
      });
      setShowStartModal(false);
      setNotice('Onboarding plan created.');
      await load();
    } catch (err: any) {
      setError(err?.message || 'Failed to start onboarding.');
    }
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsId) return;
    const itemsJson = tplForm.itemsText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line, i) => {
        const [title, phase = 'DAY_ONE', assigneeRole = 'HR'] = line.split('|').map((s) => s.trim());
        return { title, phase, assigneeRole, dueDaysOffset: i * 2 + 1, createWorkspaceTask: assigneeRole !== 'EMPLOYEE' };
      });
    try {
      await hrmsLifecycleApi.upsertOnboardingTemplate(wsId, {
        code: tplForm.code,
        name: tplForm.name,
        scopeType: tplForm.scopeType,
        itemsJson,
      });
      setShowTemplateModal(false);
      setTplForm((f) => ({ ...f, code: '', name: '' }));
      setNotice('Onboarding template saved.');
      await load();
    } catch (err: any) {
      setError(err?.message || 'Failed to save template.');
    }
  };

  const probationPlans = plans.filter((p) => p.probationStatus !== 'CONFIRMED');

  return (
    <HrmsShell
      title="Employee Onboarding & Probation"
      subtitle="Configurable pre-joining forms, cross-department checklists, Tasks integration, and probation confirmations."
      actions={
        canManage ? (
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setShowTemplateModal(true)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium hover:bg-surface-hover">
              <ClipboardList className="h-3.5 w-3.5" /> New template
            </button>
            <button type="button" onClick={() => setShowStartModal(true)} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-foreground px-3 text-xs font-medium text-background">
              <Plus className="h-3.5 w-3.5" /> Start onboarding
            </button>
          </div>
        ) : undefined
      }
    >
      <div className="space-y-4">
        <LifecycleSubNav />

        {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>}
        {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{notice}</div>}

        <div className="flex items-center justify-between rounded-xl border border-border bg-card px-4 py-2.5 text-xs">
          <span className="text-muted-foreground">
            Tasks module sync:{' '}
            <strong className="text-foreground">
              {tasksSubscribed ? 'Connected — checklist tasks auto-sync into Tasks' : 'Standalone HRMS Checklist Mode (Tasks not subscribed)'}
            </strong>
          </span>
          <LifecycleStatusBadge status={tasksSubscribed ? 'ACTIVE' : 'STANDALONE'} />
        </div>

        <SectionTabBar
          label="Onboarding sections"
          active={tab}
          onSelect={setTab}
          tabs={[
            { id: 'plans', label: 'Onboarding plans', count: plans.length },
            { id: 'probation', label: 'Probation tracker', count: probationPlans.length },
            { id: 'templates', label: 'Templates', count: templates.length },
          ]}
        />

        {tab === 'plans' && (
          <div className="space-y-3">
            {loading ? (
              <div className="rounded-xl border border-border bg-card p-8 text-center text-xs text-muted-foreground">Loading onboarding plans...</div>
            ) : plans.length === 0 ? (
              <div className="rounded-xl border border-border bg-card p-8 text-center text-xs text-muted-foreground">No onboarding plans started yet.</div>
            ) : (
              plans.map((plan) => (
                <article key={plan.id} className="rounded-xl border border-border bg-card p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold">{plan.employee?.fullName} ({plan.employee?.employeeCode})</h3>
                      <p className="text-xs text-muted-foreground">
                        {plan.employee?.designation || 'Employee'} · Start {String(plan.startDate).slice(0, 10)} · Progress {plan.progressPct}%
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <LifecycleStatusBadge status={plan.status} />
                      <LifecycleStatusBadge status={plan.probationStatus} />
                    </div>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div className="h-full bg-foreground transition-all" style={{ width: `${plan.progressPct}%` }} />
                  </div>
                  <div className="divide-y divide-border rounded-lg border border-border">
                    {(plan.tasks || []).map((t: any) => (
                      <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input type="checkbox" checked={t.status === 'COMPLETED'} onChange={() => void handleToggleTask(t)} />
                          <span className={t.status === 'COMPLETED' ? 'line-through text-muted-foreground' : 'font-medium'}>{t.title}</span>
                        </label>
                        <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                          <span className="rounded bg-muted px-1.5 py-0.5">{t.phase}</span>
                          <span className="rounded bg-muted px-1.5 py-0.5">{t.assigneeRole}</span>
                          {t.linkedTaskId && (
                            <span className="inline-flex items-center gap-0.5 text-emerald-600">
                              <Link2 className="h-3 w-3" /> Task linked
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </article>
              ))
            )}
          </div>
        )}

        {tab === 'probation' && (
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/30 text-[11px] text-muted-foreground">
                <tr>
                  <th className="px-3 py-2.5">Employee</th>
                  <th className="px-3 py-2.5">Probation ends</th>
                  <th className="px-3 py-2.5">Onboarding %</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {probationPlans.length === 0 ? (
                  <tr><td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">All onboarded employees are confirmed.</td></tr>
                ) : (
                  probationPlans.map((p) => (
                    <tr key={p.id}>
                      <td className="px-3 py-2.5 font-medium">{p.employee?.fullName} ({p.employee?.employeeCode})</td>
                      <td className="px-3 py-2.5 tabular-nums">{p.probationEndDate ? String(p.probationEndDate).slice(0, 10) : '—'}</td>
                      <td className="px-3 py-2.5 tabular-nums">{p.progressPct}%</td>
                      <td className="px-3 py-2.5"><LifecycleStatusBadge status={p.probationStatus} /></td>
                      <td className="px-3 py-2.5 text-right">
                        {canManage && (
                          <button type="button" onClick={() => setProbationPlan(p)} className="inline-flex items-center gap-1 rounded border border-border px-2.5 py-1 text-[11px] hover:bg-surface-hover">
                            <ShieldCheck className="h-3.5 w-3.5" /> Review probation
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'templates' && (
          <div className="grid gap-3 sm:grid-cols-2">
            {templates.length === 0 ? (
              <div className="col-span-2 rounded-xl border border-border bg-card p-8 text-center text-xs text-muted-foreground">
                No custom templates yet. Default workspace onboarding checklist applies automatically.
              </div>
            ) : (
              templates.map((tpl) => (
                <div key={tpl.id} className="rounded-xl border border-border bg-card p-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">{tpl.name}</span>
                    <LifecycleStatusBadge status={tpl.scopeType} />
                  </div>
                  <p className="text-[11px] text-muted-foreground">{tpl.code} · {Array.isArray(tpl.itemsJson) ? tpl.itemsJson.length : 0} checklist items</p>
                </div>
              ))
            )}
          </div>
        )}

        <NativeModalDialog open={showStartModal} onClose={() => setShowStartModal(false)} title="Start Employee Onboarding">
          <form onSubmit={handleStartPlan} className="space-y-3 text-xs">
            <select required value={startForm.employeeId} onChange={(e) => setStartForm({ ...startForm, employeeId: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3">
              <option value="">Select employee</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.fullName} ({e.employeeCode})</option>)}
            </select>
            <select value={startForm.templateId} onChange={(e) => setStartForm({ ...startForm, templateId: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3">
              <option value="">Auto-match best template</option>
              {templates.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.scopeType})</option>)}
            </select>
            <input type="date" value={startForm.startDate} onChange={(e) => setStartForm({ ...startForm, startDate: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3" />
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={startForm.syncWorkspaceTasks} onChange={(e) => setStartForm({ ...startForm, syncWorkspaceTasks: e.target.checked })} />
              <span>Sync departmental tasks into Tasks module (when subscribed)</span>
            </label>
            <button type="submit" className="h-9 w-full rounded-lg bg-foreground font-medium text-background">Launch onboarding</button>
          </form>
        </NativeModalDialog>

        <NativeModalDialog open={showTemplateModal} onClose={() => setShowTemplateModal(false)} title="Create Onboarding Template">
          <form onSubmit={handleSaveTemplate} className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <input required placeholder="Code (e.g. ENG-ONB)" value={tplForm.code} onChange={(e) => setTplForm({ ...tplForm, code: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3" />
              <select value={tplForm.scopeType} onChange={(e) => setTplForm({ ...tplForm, scopeType: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3">
                <option value="WORKSPACE">Workspace default</option>
                <option value="DEPARTMENT">Department</option>
                <option value="DESIGNATION">Designation</option>
                <option value="EMPLOYMENT_TYPE">Employment type</option>
              </select>
            </div>
            <input required placeholder="Template name" value={tplForm.name} onChange={(e) => setTplForm({ ...tplForm, name: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3" />
            <textarea rows={5} value={tplForm.itemsText} onChange={(e) => setTplForm({ ...tplForm, itemsText: e.target.value })} className="w-full rounded-lg border border-border bg-card p-2.5 font-mono text-[11px]" />
            <button type="submit" className="h-9 w-full rounded-lg bg-foreground font-medium text-background">Save template</button>
          </form>
        </NativeModalDialog>

        <NativeModalDialog open={Boolean(probationPlan)} onClose={() => setProbationPlan(null)} title={`Probation Review — ${probationPlan?.employee?.fullName || ''}`}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!wsId || !probationPlan) return;
              void hrmsLifecycleApi
                .submitProbationReview(wsId, probationPlan.id, {
                  decision: probForm.decision,
                  extendedUntilDate: probForm.decision === 'EXTEND' ? probForm.extendedUntilDate : undefined,
                  evaluationNotes: probForm.evaluationNotes,
                })
                .then(() => {
                  setProbationPlan(null);
                  setNotice('Probation decision applied.');
                  return load();
                });
            }}
            className="space-y-3 text-xs"
          >
            <select value={probForm.decision} onChange={(e) => setProbForm({ ...probForm, decision: e.target.value as any })} className="h-9 w-full rounded-lg border border-border bg-card px-3">
              <option value="CONFIRM">Confirm employment (ACTIVE)</option>
              <option value="EXTEND">Extend probation</option>
              <option value="TERMINATE">Do not confirm</option>
            </select>
            {probForm.decision === 'EXTEND' && (
              <input required type="date" value={probForm.extendedUntilDate} onChange={(e) => setProbForm({ ...probForm, extendedUntilDate: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3" />
            )}
            <textarea required rows={3} placeholder="Evaluation summary & confirmation rationale" value={probForm.evaluationNotes} onChange={(e) => setProbForm({ ...probForm, evaluationNotes: e.target.value })} className="w-full rounded-lg border border-border bg-card p-2.5" />
            <button type="submit" className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-foreground font-medium text-background">
              <CheckCircle2 className="h-4 w-4" /> Record probation decision
            </button>
          </form>
        </NativeModalDialog>
      </div>
    </HrmsShell>
  );
}
