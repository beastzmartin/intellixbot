'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Award, BookOpen, GraduationCap, Plus, ShieldAlert, TrendingUp } from 'lucide-react';
import { HrmsShell } from '@/components/hrms/HrmsShell';
import { LifecycleStatusBadge, LifecycleSubNav, SectionTabBar } from '@/components/hrms/LifecycleSubNav';
import { NativeModalDialog } from '@/components/hrms/PayrollSubNav';
import { hrmsApi } from '@/lib/api/hrms.api';
import { hrmsLifecycleApi } from '@/lib/api/hrms-lifecycle.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

export default function HrmsLearningPage() {
  const { activeWorkspaceId: wsId, hasPermission } = useWorkspace();
  const canManage = hasPermission('hrms.learning.manage');

  const [tab, setTab] = useState<'programs' | 'skills' | 'gaps' | 'certs' | 'succession'>('programs');
  const [programs, setPrograms] = useState<any[]>([]);
  const [enrollments, setEnrollments] = useState<any[]>([]);
  const [skillsData, setSkillsData] = useState<{ skills: any[]; competencies: any[]; employeeSkills: any[] }>({ skills: [], competencies: [], employeeSkills: [] });
  const [gaps, setGaps] = useState<any[]>([]);
  const [certs, setCerts] = useState<any[]>([]);
  const [succession, setSuccession] = useState<any[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showProgramModal, setShowProgramModal] = useState(false);
  const [showEnrollModal, setShowEnrollModal] = useState(false);
  const [showSkillModal, setShowSkillModal] = useState(false);
  const [showCertModal, setShowCertModal] = useState(false);
  const [showSuccModal, setShowSuccModal] = useState(false);

  const [progForm, setProgForm] = useState({ code: '', title: '', category: 'TECHNICAL', deliveryMode: 'SELF_PACED', durationHours: '4', isMandatory: false });
  const [enrollForm, setEnrollForm] = useState({ programId: '', employeeId: '', dueDate: '' });
  const [skillForm, setSkillForm] = useState({ code: '', name: '', category: 'TECHNICAL', maxLevel: '5' });
  const [certForm, setCertForm] = useState({ name: '', issuingAuthority: '', credentialId: '', issueDate: new Date().toISOString().slice(0, 10), expiryDate: '' });
  const [succForm, setSuccForm] = useState({ criticalRoleTitle: '', riskOfLoss: 'MEDIUM', impactOfLoss: 'HIGH', candidateEmployeeId: '', readiness: 'READY_1_YEAR' });

  const load = useCallback(async () => {
    if (!wsId) return;
    setLoading(true);
    setError(null);
    try {
      const [pRes, sRes, gRes, cRes, succRes, eRes] = await Promise.all([
        hrmsLifecycleApi.listPrograms(wsId),
        hrmsLifecycleApi.listSkills(wsId),
        hrmsLifecycleApi.getSkillGaps(wsId),
        hrmsLifecycleApi.listCertifications(wsId),
        canManage ? hrmsLifecycleApi.listSuccession(wsId).catch(() => []) : Promise.resolve([]),
        hrmsApi.listEmployees(wsId, { pageSize: 100 }).catch(() => ({ items: [] })),
      ]);
      setPrograms(pRes?.programs || []);
      setEnrollments(pRes?.enrollments || []);
      setSkillsData(sRes || { skills: [], competencies: [], employeeSkills: [] });
      setGaps(gRes?.items || []);
      setCerts(cRes || []);
      setSuccession(succRes || []);
      setEmployees((eRes as any)?.items || []);
    } catch (e: any) {
      setError(e?.message || 'Failed to load learning data.');
    } finally {
      setLoading(false);
    }
  }, [wsId, canManage]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <HrmsShell
      title="Learning, Skills & Succession"
      subtitle="Training programs, mandatory assignments, competency matrices, department skill gap analysis, certifications, and succession plans."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setShowCertModal(true)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium hover:bg-surface-hover">
            <Award className="h-3.5 w-3.5" /> Add certification
          </button>
          {canManage && (
            <>
              <button type="button" onClick={() => setShowSkillModal(true)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium hover:bg-surface-hover">
                Add skill
              </button>
              <button type="button" onClick={() => setShowEnrollModal(true)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium hover:bg-surface-hover">
                Assign training
              </button>
              <button type="button" onClick={() => setShowProgramModal(true)} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-foreground px-3 text-xs font-medium text-background">
                <Plus className="h-3.5 w-3.5" /> New program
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
          label="Learning sections"
          active={tab}
          onSelect={setTab}
          tabs={[
            { id: 'programs', label: 'Training & enrollments', count: enrollments.length },
            { id: 'skills', label: 'Skills & matrix', count: skillsData.skills.length },
            { id: 'gaps', label: 'Skill gap analysis', count: gaps.length },
            { id: 'certs', label: 'Certifications', count: certs.length },
            ...(canManage ? [{ id: 'succession' as const, label: 'Succession planning', count: succession.length }] : []),
          ]}
        />

        {tab === 'programs' && (
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="rounded-xl border border-border bg-card p-4 space-y-3">
              <h2 className="text-xs font-semibold flex items-center gap-1.5"><BookOpen className="h-3.5 w-3.5" /> Training catalog ({programs.length})</h2>
              {loading ? <p className="text-xs text-muted-foreground">Loading...</p> : programs.length === 0 ? (
                <p className="text-xs text-muted-foreground">No training programs created yet.</p>
              ) : (
                <div className="divide-y divide-border">
                  {programs.map((p) => (
                    <div key={p.id} className="flex items-center justify-between py-2 text-xs">
                      <div>
                        <p className="font-medium">{p.title}</p>
                        <p className="text-[11px] text-muted-foreground">{p.code} · {p.category} · {Number(p.durationHours)}h {p.isMandatory ? '· Mandatory' : ''}</p>
                      </div>
                      <span className="text-[11px] text-muted-foreground tabular-nums">{p._count?.enrollments ?? 0} enrolled</span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-xl border border-border bg-card p-4 space-y-3">
              <h2 className="text-xs font-semibold flex items-center gap-1.5"><GraduationCap className="h-3.5 w-3.5" /> Assigned trainings ({enrollments.length})</h2>
              {enrollments.length === 0 ? (
                <p className="text-xs text-muted-foreground">No enrollments in scope.</p>
              ) : (
                <div className="divide-y divide-border">
                  {enrollments.map((en) => (
                    <div key={en.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                      <div>
                        <p className="font-medium">{en.program?.title}</p>
                        <p className="text-[11px] text-muted-foreground">{en.employee?.fullName} · {en.progressPct}% {en.dueDate ? `· Due ${String(en.dueDate).slice(0, 10)}` : ''}</p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <LifecycleStatusBadge status={en.status} />
                        {en.status !== 'COMPLETED' && (
                          <button
                            type="button"
                            onClick={() => void hrmsLifecycleApi.updateEnrollment(wsId!, en.id, { status: 'COMPLETED', progressPct: 100 }).then(load)}
                            className="rounded border border-border px-2 py-0.5 text-[11px] hover:bg-surface-hover"
                          >
                            Mark complete
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {tab === 'skills' && (
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-border bg-card p-4 space-y-2 text-xs">
              <h2 className="font-semibold">Skill catalog ({skillsData.skills.length})</h2>
              {skillsData.skills.map((s) => (
                <div key={s.id} className="flex items-center justify-between border-b border-border py-2 last:border-0">
                  <span>{s.name} <span className="text-muted-foreground">({s.code})</span></span>
                  <span className="rounded bg-muted px-1.5 py-0.5 text-[10px]">{s.category}</span>
                </div>
              ))}
            </div>
            <div className="rounded-xl border border-border bg-card p-4 space-y-2 text-xs">
              <h2 className="font-semibold">Employee skill profiles ({skillsData.employeeSkills.length})</h2>
              {skillsData.employeeSkills.map((es) => (
                <div key={es.id} className="flex items-center justify-between border-b border-border py-2 last:border-0">
                  <div>
                    <p className="font-medium">{es.employee?.fullName} — {es.skill?.name}</p>
                    <p className="text-[11px] text-muted-foreground">Self: {es.selfLevel}/{es.skill?.maxLevel || 5} · Assessed: {es.assessedLevel ?? '—'}</p>
                  </div>
                  <span className="tabular-nums font-semibold">Target {es.targetLevel ?? '—'}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'gaps' && (
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/30 text-[11px] text-muted-foreground">
                <tr>
                  <th className="px-3 py-2.5">Department</th>
                  <th className="px-3 py-2.5">Skill</th>
                  <th className="px-3 py-2.5">Required vs Avg</th>
                  <th className="px-3 py-2.5">Below target</th>
                  <th className="px-3 py-2.5">Gap score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {gaps.length === 0 ? (
                  <tr><td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">Define role competencies to view department skill gaps.</td></tr>
                ) : (
                  gaps.map((g) => (
                    <tr key={g.competencyId}>
                      <td className="px-3 py-2.5 font-medium">{g.departmentName}</td>
                      <td className="px-3 py-2.5">{g.skillName}</td>
                      <td className="px-3 py-2.5 tabular-nums">{g.averageLevel} / {g.requiredLevel}</td>
                      <td className="px-3 py-2.5 tabular-nums">{g.employeesBelowTarget} of {g.employeesEvaluated}</td>
                      <td className="px-3 py-2.5 tabular-nums font-semibold">{g.gapScore > 0 ? `-${g.gapScore}` : 'On target'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'certs' && (
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/30 text-[11px] text-muted-foreground">
                <tr>
                  <th className="px-3 py-2.5">Certification</th>
                  <th className="px-3 py-2.5">Employee</th>
                  <th className="px-3 py-2.5">Authority</th>
                  <th className="px-3 py-2.5">Expiry</th>
                  <th className="px-3 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {certs.length === 0 ? (
                  <tr><td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">No certifications recorded yet.</td></tr>
                ) : (
                  certs.map((c) => (
                    <tr key={c.id}>
                      <td className="px-3 py-2.5 font-medium">{c.name}</td>
                      <td className="px-3 py-2.5">{c.employee?.fullName}</td>
                      <td className="px-3 py-2.5 text-muted-foreground">{c.issuingAuthority}</td>
                      <td className="px-3 py-2.5 tabular-nums">{c.expiryDate ? String(c.expiryDate).slice(0, 10) : 'No expiry'}</td>
                      <td className="px-3 py-2.5"><LifecycleStatusBadge status={c.computedStatus || c.status} /></td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'succession' && canManage && (
          <div className="space-y-3">
            <div className="flex justify-end">
              <button type="button" onClick={() => setShowSuccModal(true)} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-foreground px-3 text-xs font-medium text-background">
                <TrendingUp className="h-3.5 w-3.5" /> Add succession plan
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {succession.map((sp) => (
                <div key={sp.id} className="rounded-xl border border-border bg-card p-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <h3 className="font-semibold">{sp.criticalRoleTitle}</h3>
                    <span className="inline-flex items-center gap-1 text-[11px]"><ShieldAlert className="h-3.5 w-3.5" /> Risk: {sp.riskOfLoss} / Impact: {sp.impactOfLoss}</span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">{Array.isArray(sp.candidatesJson) ? sp.candidatesJson.length : 0} designated successor(s)</p>
                </div>
              ))}
            </div>
          </div>
        )}

        <NativeModalDialog open={showProgramModal} onClose={() => setShowProgramModal(false)} title="Create Training Program">
          <form onSubmit={(e) => { e.preventDefault(); void hrmsLifecycleApi.upsertProgram(wsId!, { ...progForm, durationHours: Number(progForm.durationHours) || 1 }).then(() => { setShowProgramModal(false); setNotice('Training program saved.'); return load(); }); }} className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <input required placeholder="Code (e.g. SEC-101)" value={progForm.code} onChange={(e) => setProgForm({ ...progForm, code: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3" />
              <input type="number" step="0.5" placeholder="Hours" value={progForm.durationHours} onChange={(e) => setProgForm({ ...progForm, durationHours: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3" />
            </div>
            <input required placeholder="Program title" value={progForm.title} onChange={(e) => setProgForm({ ...progForm, title: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3" />
            <label className="flex items-center gap-2"><input type="checkbox" checked={progForm.isMandatory} onChange={(e) => setProgForm({ ...progForm, isMandatory: e.target.checked })} /> Mandatory compliance training</label>
            <button type="submit" className="h-9 w-full rounded-lg bg-foreground font-medium text-background">Save program</button>
          </form>
        </NativeModalDialog>

        <NativeModalDialog open={showEnrollModal} onClose={() => setShowEnrollModal(false)} title="Assign Training">
          <form onSubmit={(e) => { e.preventDefault(); void hrmsLifecycleApi.enrollEmployees(wsId!, { programId: enrollForm.programId, employeeIds: [enrollForm.employeeId], dueDate: enrollForm.dueDate || undefined }).then(() => { setShowEnrollModal(false); setNotice('Training assigned.'); return load(); }); }} className="space-y-3 text-xs">
            <select required value={enrollForm.programId} onChange={(e) => setEnrollForm({ ...enrollForm, programId: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3">
              <option value="">Select training program</option>
              {programs.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
            </select>
            <select required value={enrollForm.employeeId} onChange={(e) => setEnrollForm({ ...enrollForm, employeeId: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3">
              <option value="">Select employee</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.fullName} ({e.employeeCode})</option>)}
            </select>
            <input type="date" value={enrollForm.dueDate} onChange={(e) => setEnrollForm({ ...enrollForm, dueDate: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3" />
            <button type="submit" className="h-9 w-full rounded-lg bg-foreground font-medium text-background">Enroll employee</button>
          </form>
        </NativeModalDialog>

        <NativeModalDialog open={showSkillModal} onClose={() => setShowSkillModal(false)} title="Add Skill">
          <form onSubmit={(e) => { e.preventDefault(); void hrmsLifecycleApi.upsertSkill(wsId!, { ...skillForm, maxLevel: Number(skillForm.maxLevel) || 5 }).then(() => { setShowSkillModal(false); return load(); }); }} className="space-y-3 text-xs">
            <input required placeholder="Skill code (e.g. TS-ARCH)" value={skillForm.code} onChange={(e) => setSkillForm({ ...skillForm, code: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3" />
            <input required placeholder="Skill name" value={skillForm.name} onChange={(e) => setSkillForm({ ...skillForm, name: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3" />
            <button type="submit" className="h-9 w-full rounded-lg bg-foreground font-medium text-background">Save skill</button>
          </form>
        </NativeModalDialog>

        <NativeModalDialog open={showCertModal} onClose={() => setShowCertModal(false)} title="Record Employee Certification">
          <form onSubmit={(e) => { e.preventDefault(); void hrmsLifecycleApi.createCertification(wsId!, { ...certForm, expiryDate: certForm.expiryDate || undefined }).then(() => { setShowCertModal(false); return load(); }); }} className="space-y-3 text-xs">
            <input required placeholder="Certification name" value={certForm.name} onChange={(e) => setCertForm({ ...certForm, name: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3" />
            <input required placeholder="Issuing authority" value={certForm.issuingAuthority} onChange={(e) => setCertForm({ ...certForm, issuingAuthority: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3" />
            <div className="grid grid-cols-2 gap-2">
              <input required type="date" value={certForm.issueDate} onChange={(e) => setCertForm({ ...certForm, issueDate: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3" />
              <input type="date" value={certForm.expiryDate} onChange={(e) => setCertForm({ ...certForm, expiryDate: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3" />
            </div>
            <button type="submit" className="h-9 w-full rounded-lg bg-foreground font-medium text-background">Save certification</button>
          </form>
        </NativeModalDialog>

        <NativeModalDialog open={showSuccModal} onClose={() => setShowSuccModal(false)} title="Create Succession Plan">
          <form onSubmit={(e) => { e.preventDefault(); void hrmsLifecycleApi.upsertSuccession(wsId!, { criticalRoleTitle: succForm.criticalRoleTitle, riskOfLoss: succForm.riskOfLoss, impactOfLoss: succForm.impactOfLoss, candidatesJson: succForm.candidateEmployeeId ? [{ employeeId: succForm.candidateEmployeeId, readiness: succForm.readiness }] : [] }).then(() => { setShowSuccModal(false); return load(); }); }} className="space-y-3 text-xs">
            <input required placeholder="Critical role title" value={succForm.criticalRoleTitle} onChange={(e) => setSuccForm({ ...succForm, criticalRoleTitle: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3" />
            <select value={succForm.candidateEmployeeId} onChange={(e) => setSuccForm({ ...succForm, candidateEmployeeId: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3">
              <option value="">Select successor candidate</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.fullName} ({e.employeeCode})</option>)}
            </select>
            <button type="submit" className="h-9 w-full rounded-lg bg-foreground font-medium text-background">Save succession plan</button>
          </form>
        </NativeModalDialog>
      </div>
    </HrmsShell>
  );
}
