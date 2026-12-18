'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  Briefcase,
  Calendar,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Globe,
  MessageSquare,
  Plus,
  Wand2,
  UserCheck,
} from 'lucide-react';
import { HrmsShell } from '@/components/hrms/HrmsShell';
import { LifecycleStatusBadge, LifecycleSubNav, SectionTabBar } from '@/components/hrms/LifecycleSubNav';
import { NativeModalDialog } from '@/components/hrms/PayrollSubNav';
import { hrmsApi } from '@/lib/api/hrms.api';
import { hrmsLifecycleApi } from '@/lib/api/hrms-lifecycle.api';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

export default function HrmsRecruitmentPage() {
  const { user } = useAuth();
  const { activeWorkspaceId: wsId, hasPermission } = useWorkspace();
  const canManage = hasPermission('hrms.recruitment.manage');

  const [tab, setTab] = useState<'pipeline' | 'openings' | 'requisitions' | 'careers'>('pipeline');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [pipeline, setPipeline] = useState<any>(null);
  const [openings, setOpenings] = useState<any[]>([]);
  const [requisitions, setRequisitions] = useState<any[]>([]);
  const [careers, setCareers] = useState<any>(null);
  const [employees, setEmployees] = useState<any[]>([]);
  const [selectedOpeningId, setSelectedOpeningId] = useState<string>('');
  const [activeApp, setActiveApp] = useState<any | null>(null);

  // Modals
  const [showOpeningModal, setShowOpeningModal] = useState(false);
  const [showReqModal, setShowReqModal] = useState(false);
  const [showCandModal, setShowCandModal] = useState(false);
  const [showInterviewModal, setShowInterviewModal] = useState(false);
  const [showOfferModal, setShowOfferModal] = useState(false);
  const [aiDraft, setAiDraft] = useState<{ text: string; disclaimer: string } | null>(null);
  const [aiLoading, setAiLoading] = useState(false);

  // Forms
  const [reqForm, setReqForm] = useState({ title: '', vacancyCount: '1', employmentType: 'FULL_TIME', workMode: 'HYBRID', minSalary: '', maxSalary: '', justification: '' });
  const [openingForm, setOpeningForm] = useState({ title: '', locationText: 'Bengaluru / Hybrid', employmentType: 'FULL_TIME', workMode: 'HYBRID', vacancyCount: '1', description: '', requirements: '', isPublic: true, showSalaryPublicly: false });
  const [candForm, setCandForm] = useState({ openingId: '', fullName: '', email: '', phone: '', currentCompany: '', currentDesignation: '', experienceYears: '', source: 'DIRECT', tags: '' });
  const [resumeFile, setResumeFile] = useState<File | null>(null);
  const [intForm, setIntForm] = useState({ stageKey: 'INTERVIEW', title: 'Technical Round 1', interviewType: 'VIDEO', scheduledAt: '', durationMinutes: '45', meetingLinkOrLocation: '', interviewerId: '' });
  const [feedbackForm, setFeedbackForm] = useState({ interviewId: '', overallScore: '4', recommendation: 'HIRE' as 'STRONG_HIRE' | 'HIRE' | 'NEUTRAL' | 'NO_HIRE', pros: '', cons: '' });
  const [offerForm, setOfferForm] = useState({ proposedJoiningDate: new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10), annualCtc: '', currency: 'INR', letterContent: '' });
  const [commForm, setCommForm] = useState({ channel: 'NOTE' as 'EMAIL' | 'CALL' | 'NOTE' | 'MESSAGE', subject: '', body: '' });

  const loadAll = useCallback(async () => {
    if (!wsId) return;
    setLoading(true);
    setError(null);
    try {
      const [pipeRes, openRes, reqRes, carRes, empRes] = await Promise.all([
        hrmsLifecycleApi.getPipeline(wsId, selectedOpeningId || undefined),
        hrmsLifecycleApi.listOpenings(wsId),
        hrmsLifecycleApi.listRequisitions(wsId),
        hrmsLifecycleApi.getCareersSettings(wsId),
        hrmsApi.listEmployees(wsId, { pageSize: 100 }).catch(() => ({ items: [] })),
      ]);
      setPipeline(pipeRes);
      setOpenings(openRes || []);
      setRequisitions(reqRes || []);
      setCareers(carRes);
      setEmployees((empRes as any)?.items || []);
      if (!candForm.openingId && openRes?.length) {
        setCandForm((f) => ({ ...f, openingId: openRes[0].id }));
      }
      if (activeApp) {
        const refreshed = (pipeRes?.applications || []).find((a: any) => a.id === activeApp.id);
        if (refreshed) setActiveApp(refreshed);
      }
    } catch (e: any) {
      setError(e?.message || 'Failed to load recruitment data.');
    } finally {
      setLoading(false);
    }
  }, [wsId, selectedOpeningId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleMoveStage = async (appId: string, targetStage: string) => {
    if (!wsId || !canManage) return;
    try {
      await hrmsLifecycleApi.moveStage(wsId, appId, { targetStage });
      setNotice(`Candidate moved to ${targetStage}.`);
      await loadAll();
    } catch (e: any) {
      setError(e?.message || 'Could not update stage.');
    }
  };

  const handleCreateOpening = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsId) return;
    try {
      await hrmsLifecycleApi.upsertOpening(wsId, {
        ...openingForm,
        vacancyCount: Number(openingForm.vacancyCount) || 1,
        status: 'OPEN',
      });
      setShowOpeningModal(false);
      setOpeningForm({ title: '', locationText: 'Bengaluru / Hybrid', employmentType: 'FULL_TIME', workMode: 'HYBRID', vacancyCount: '1', description: '', requirements: '', isPublic: true, showSalaryPublicly: false });
      setNotice('Job opening published.');
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'Failed to save opening.');
    }
  };

  const handleCreateReq = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsId) return;
    try {
      await hrmsLifecycleApi.createRequisition(wsId, {
        title: reqForm.title,
        vacancyCount: Number(reqForm.vacancyCount) || 1,
        employmentType: reqForm.employmentType,
        workMode: reqForm.workMode,
        minSalary: reqForm.minSalary ? Number(reqForm.minSalary) : undefined,
        maxSalary: reqForm.maxSalary ? Number(reqForm.maxSalary) : undefined,
        justification: reqForm.justification,
      });
      setShowReqModal(false);
      setReqForm({ title: '', vacancyCount: '1', employmentType: 'FULL_TIME', workMode: 'HYBRID', minSalary: '', maxSalary: '', justification: '' });
      setNotice('Job requisition submitted for approval.');
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'Failed to create requisition.');
    }
  };

  const handleCreateCandidate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsId) return;
    try {
      await hrmsLifecycleApi.createApplication(
        wsId,
        {
          openingId: candForm.openingId,
          fullName: candForm.fullName,
          email: candForm.email,
          phone: candForm.phone || undefined,
          currentCompany: candForm.currentCompany || undefined,
          currentDesignation: candForm.currentDesignation || undefined,
          experienceYears: candForm.experienceYears ? Number(candForm.experienceYears) : undefined,
          source: candForm.source,
          tags: candForm.tags ? candForm.tags.split(',').map((t) => t.trim()).filter(Boolean) : [],
        },
        resumeFile,
      );
      setShowCandModal(false);
      setResumeFile(null);
      setCandForm((f) => ({ ...f, fullName: '', email: '', phone: '', currentCompany: '', currentDesignation: '', experienceYears: '', tags: '' }));
      setNotice('Candidate added to pipeline.');
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'Failed to add candidate.');
    }
  };

  const handleConvertHire = async (appId: string) => {
    if (!wsId) return;
    try {
      const res = await hrmsLifecycleApi.convertCandidateToEmployee(wsId, appId, { autoStartOnboarding: true });
      setNotice(`Converted hired candidate to Employee ${res?.employee?.employeeCode} and started onboarding.`);
      await loadAll();
    } catch (err: any) {
      setError(err?.message || 'Conversion failed.');
    }
  };

  const handleAiJdDraft = async () => {
    if (!wsId || !openingForm.title.trim()) return;
    setAiLoading(true);
    try {
      const res = await hrmsLifecycleApi.generateAiDraft(wsId, {
        kind: 'JOB_DESCRIPTION',
        prompt: `Write a structured job description and interview rubric for ${openingForm.title} (${openingForm.employmentType}, ${openingForm.workMode}, ${openingForm.locationText}).`,
      });
      setAiDraft({ text: res.draftText, disclaimer: res.disclaimer });
      setOpeningForm((f) => ({ ...f, description: res.draftText }));
    } catch (err: any) {
      setError(err?.message || 'AI draft unavailable — you can write the description directly.');
    } finally {
      setAiLoading(false);
    }
  };

  const stages: Array<{ key: string; label: string; order: number }> = pipeline?.stages || [];
  const applications: any[] = pipeline?.applications || [];

  return (
    <HrmsShell
      title="Recruitment & Applicant Tracking"
      subtitle="Manage job requisitions, Kanban candidate pipelines, structured interviews, offers, and zero-duplicate hire conversion."
      actions={
        canManage ? (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowReqModal(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium hover:bg-surface-hover"
            >
              <FileText className="h-3.5 w-3.5" /> New requisition
            </button>
            <button
              type="button"
              onClick={() => setShowOpeningModal(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium hover:bg-surface-hover"
            >
              <Briefcase className="h-3.5 w-3.5" /> New opening
            </button>
            <button
              type="button"
              onClick={() => setShowCandModal(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-foreground px-3 text-xs font-medium text-background hover:opacity-90"
            >
              <Plus className="h-3.5 w-3.5" /> Add candidate
            </button>
          </div>
        ) : undefined
      }
    >
      <div className="space-y-4">
        <LifecycleSubNav />

        {error && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300">
            {error}
          </div>
        )}
        {notice && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
            {notice}
          </div>
        )}

        {/* KPI strip */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-border bg-card p-3.5">
            <p className="text-[11px] font-medium text-muted-foreground">Open roles</p>
            <p className="mt-1 text-xl font-semibold tabular-nums">{pipeline?.summary?.openRoles ?? 0}</p>
          </div>
          <div className="rounded-xl border border-border bg-card p-3.5">
            <p className="text-[11px] font-medium text-muted-foreground">Active candidates</p>
            <p className="mt-1 text-xl font-semibold tabular-nums">{pipeline?.summary?.activeCandidates ?? 0}</p>
          </div>
          <div className="rounded-xl border border-border bg-card p-3.5">
            <p className="text-[11px] font-medium text-muted-foreground">Offers extended</p>
            <p className="mt-1 text-xl font-semibold tabular-nums">{pipeline?.summary?.offersExtended ?? 0}</p>
          </div>
          <div className="rounded-xl border border-border bg-card p-3.5">
            <p className="text-[11px] font-medium text-muted-foreground">Hired & converted</p>
            <p className="mt-1 text-xl font-semibold tabular-nums">{pipeline?.summary?.hiredCount ?? 0}</p>
          </div>
        </div>

        <SectionTabBar
          label="Recruitment sections"
          active={tab}
          onSelect={setTab}
          tabs={[
            { id: 'pipeline', label: 'Kanban pipeline', count: applications.length },
            { id: 'openings', label: 'Job openings', count: openings.length },
            { id: 'requisitions', label: 'Requisitions', count: requisitions.length },
            { id: 'careers', label: 'Public careers portal' },
          ]}
        />

        {tab === 'pipeline' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <select
                value={selectedOpeningId}
                onChange={(e) => setSelectedOpeningId(e.target.value)}
                aria-label="Filter by job opening"
                className="h-8 rounded-lg border border-border bg-card px-2.5 text-xs"
              >
                <option value="">All job openings</option>
                {openings.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.openingCode} — {o.title}
                  </option>
                ))}
              </select>
              <span className="text-xs text-muted-foreground">
                Use stage controls on any card to move candidates with pointer or keyboard.
              </span>
            </div>

            {loading ? (
              <div className="rounded-xl border border-border bg-card p-8 text-center text-xs text-muted-foreground">
                Loading recruitment pipeline...
              </div>
            ) : (
              <div className="flex gap-3 overflow-x-auto pb-2">
                {stages.map((st, idx) => {
                  const colApps = applications.filter((a) => a.currentStage === st.key);
                  const nextStage = stages[idx + 1];
                  return (
                    <section
                      key={st.key}
                      aria-label={`${st.label} stage`}
                      className="flex w-72 shrink-0 flex-col rounded-xl border border-border bg-muted/20 p-2.5"
                    >
                      <header className="mb-2 flex items-center justify-between px-1">
                        <h3 className="text-xs font-semibold">{st.label}</h3>
                        <span className="rounded bg-card px-1.5 py-0.5 text-[11px] tabular-nums text-muted-foreground border border-border">
                          {colApps.length}
                        </span>
                      </header>
                      <div className="space-y-2">
                        {colApps.length === 0 ? (
                          <p className="rounded-lg border border-dashed border-border p-3 text-center text-[11px] text-muted-foreground">
                            No candidates
                          </p>
                        ) : (
                          colApps.map((app) => (
                            <div key={app.id} className="rounded-lg border border-border bg-card p-3 space-y-2">
                              <div className="flex items-start justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() => setActiveApp(app)}
                                  className="text-left text-xs font-semibold hover:underline"
                                >
                                  {app.candidate?.fullName}
                                </button>
                                {app.overallRating && (
                                  <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium tabular-nums">
                                    ★ {Number(app.overallRating).toFixed(1)}
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-muted-foreground truncate">
                                {app.opening?.title} · {app.candidate?.source}
                              </p>
                              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                <button
                                  type="button"
                                  onClick={() => setActiveApp(app)}
                                  className="rounded border border-border px-2 py-0.5 text-[11px] hover:bg-surface-hover"
                                >
                                  Details
                                </button>
                                {canManage && nextStage && st.key !== 'HIRED' && st.key !== 'REJECTED' && (
                                  <button
                                    type="button"
                                    onClick={() => void handleMoveStage(app.id, nextStage.key)}
                                    className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 text-[11px] hover:bg-surface-hover"
                                  >
                                    {nextStage.label} <ArrowRight className="h-3 w-3" />
                                  </button>
                                )}
                                {canManage && !app.convertedEmployeeId && ['OFFER', 'HIRED'].includes(app.currentStage) && (
                                  <button
                                    type="button"
                                    onClick={() => void handleConvertHire(app.id)}
                                    className="inline-flex items-center gap-1 rounded bg-foreground px-2 py-0.5 text-[11px] text-background"
                                  >
                                    <UserCheck className="h-3 w-3" /> Convert hire
                                  </button>
                                )}
                                {app.convertedEmployeeId && (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600">
                                    <CheckCircle2 className="h-3 w-3" /> Employee created
                                  </span>
                                )}
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </section>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {tab === 'openings' && (
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/30 text-[11px] text-muted-foreground">
                <tr>
                  <th className="px-3 py-2.5">Code / Title</th>
                  <th className="px-3 py-2.5">Type & Location</th>
                  <th className="px-3 py-2.5">Vacancies</th>
                  <th className="px-3 py-2.5">Applicants</th>
                  <th className="px-3 py-2.5">Careers</th>
                  <th className="px-3 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {openings.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                      No job openings created yet.
                    </td>
                  </tr>
                ) : (
                  openings.map((o) => (
                    <tr key={o.id} className="hover:bg-muted/20">
                      <td className="px-3 py-2.5">
                        <div className="font-medium">{o.title}</div>
                        <div className="text-[11px] text-muted-foreground">{o.openingCode}</div>
                      </td>
                      <td className="px-3 py-2.5 text-muted-foreground">
                        {o.employmentType} · {o.workMode} {o.locationText ? `· ${o.locationText}` : ''}
                      </td>
                      <td className="px-3 py-2.5 tabular-nums">
                        {o.filledCount}/{o.vacancyCount}
                      </td>
                      <td className="px-3 py-2.5 tabular-nums">{o._count?.applications ?? 0}</td>
                      <td className="px-3 py-2.5">{o.isPublic ? 'Public' : 'Internal'}</td>
                      <td className="px-3 py-2.5">
                        <LifecycleStatusBadge status={o.status} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'requisitions' && (
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/30 text-[11px] text-muted-foreground">
                <tr>
                  <th className="px-3 py-2.5">Requisition</th>
                  <th className="px-3 py-2.5">Vacancies</th>
                  <th className="px-3 py-2.5">Salary band</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {requisitions.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                      No hiring requisitions yet.
                    </td>
                  </tr>
                ) : (
                  requisitions.map((r) => (
                    <tr key={r.id}>
                      <td className="px-3 py-2.5">
                        <div className="font-medium">{r.title}</div>
                        <div className="text-[11px] text-muted-foreground">{r.requisitionNumber} · {r.employmentType}</div>
                      </td>
                      <td className="px-3 py-2.5 tabular-nums">{r.filledCount}/{r.vacancyCount}</td>
                      <td className="px-3 py-2.5 tabular-nums text-muted-foreground">
                        {r.minSalary || r.maxSalary ? `${r.currency} ${r.minSalary ?? '—'} – ${r.maxSalary ?? '—'}` : 'Restricted / Unset'}
                      </td>
                      <td className="px-3 py-2.5"><LifecycleStatusBadge status={r.status} /></td>
                      <td className="px-3 py-2.5 text-right">
                        {canManage && r.status === 'PENDING_APPROVAL' && (
                          <div className="inline-flex gap-1.5">
                            {r.requestedById !== user?.id ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => void hrmsLifecycleApi.decideRequisition(wsId!, r.id, { decision: 'APPROVED' }).then(loadAll).catch((e: any) => setError(e?.message || 'Failed to approve requisition.'))}
                                  className="rounded border border-emerald-300 px-2 py-0.5 text-[11px] text-emerald-700 hover:bg-emerald-50"
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void hrmsLifecycleApi.decideRequisition(wsId!, r.id, { decision: 'REJECTED' }).then(loadAll).catch((e: any) => setError(e?.message || 'Failed to reject requisition.'))}
                                  className="rounded border border-rose-300 px-2 py-0.5 text-[11px] text-rose-700 hover:bg-rose-50"
                                >
                                  Reject
                                </button>
                              </>
                            ) : (
                              <span className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] text-amber-800">
                                Awaiting checker
                              </span>
                            )}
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

        {tab === 'careers' && careers && (
          <div className="rounded-xl border border-border bg-card p-4 space-y-3 max-w-2xl">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold">Optional Public Careers Portal</h2>
                <p className="text-xs text-muted-foreground">
                  Allow external applicants to browse public open roles and submit resumes directly into your ATS pipeline.
                </p>
              </div>
              <LifecycleStatusBadge status={careers.careersPortalEnabled ? 'ACTIVE' : 'DISABLED'} />
            </div>
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/30 p-3 text-xs">
              <Globe className="h-4 w-4 text-muted-foreground" />
              <code className="font-mono text-[11px]">{careers.publicUrlPath}</code>
              {careers.careersPortalEnabled && (
                <a
                  href={careers.publicUrlPath}
                  target="_blank"
                  rel="noreferrer"
                  className="ml-auto inline-flex items-center gap-1 font-medium underline"
                >
                  Open portal <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
            {canManage && (
              <button
                type="button"
                onClick={() =>
                  void hrmsLifecycleApi
                    .updateCareersSettings(wsId!, { careersPortalEnabled: !careers.careersPortalEnabled })
                    .then(() => {
                      setNotice('Careers portal setting updated.');
                      return loadAll();
                    })
                }
                className="inline-flex h-8 items-center rounded-lg bg-foreground px-3 text-xs font-medium text-background"
              >
                {careers.careersPortalEnabled ? 'Disable public careers portal' : 'Enable public careers portal'}
              </button>
            )}
          </div>
        )}

        {/* Active Candidate Application Drawer / Panel */}
        {activeApp && (
          <NativeModalDialog
            open={Boolean(activeApp)}
            onClose={() => setActiveApp(null)}
            title={`${activeApp.candidate?.fullName} — ${activeApp.opening?.title}`}
          >
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                <div>
                  <p className="text-muted-foreground">
                    {activeApp.candidate?.email} {activeApp.candidate?.phone ? `· ${activeApp.candidate.phone}` : ''}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {activeApp.candidate?.currentDesignation || 'Candidate'} {activeApp.candidate?.currentCompany ? `at ${activeApp.candidate.currentCompany}` : ''} · Source: {activeApp.candidate?.source}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <LifecycleStatusBadge status={activeApp.currentStage} />
                  {activeApp.candidate?.resumeAssetId && (
                    <button
                      type="button"
                      onClick={() => void hrmsLifecycleApi.downloadResume(wsId!, activeApp.candidate.id, activeApp.candidate.fullName)}
                      className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 text-[11px]"
                    >
                      <Download className="h-3 w-3" /> Resume
                    </button>
                  )}
                  {canManage && (
                    <>
                      <button
                        type="button"
                        onClick={() => setShowInterviewModal(true)}
                        className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 text-[11px]"
                      >
                        <Calendar className="h-3 w-3" /> Schedule interview
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowOfferModal(true)}
                        className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 text-[11px]"
                      >
                        <FileText className="h-3 w-3" /> Generate offer
                      </button>
                      {!activeApp.convertedEmployeeId && (
                        <button
                          type="button"
                          onClick={() => void handleConvertHire(activeApp.id)}
                          className="inline-flex items-center gap-1 rounded bg-foreground px-2 py-1 text-[11px] text-background"
                        >
                          <UserCheck className="h-3 w-3" /> Convert to employee
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* Interviews */}
              <div>
                <h4 className="mb-1.5 font-semibold">Interviews ({activeApp.interviews?.length || 0})</h4>
                {(activeApp.interviews || []).length === 0 ? (
                  <p className="text-muted-foreground">No interviews scheduled.</p>
                ) : (
                  <div className="space-y-2">
                    {activeApp.interviews.map((iv: any) => (
                      <div key={iv.id} className="rounded-lg border border-border p-2.5 space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="font-medium">{iv.title} ({iv.interviewType})</span>
                          <LifecycleStatusBadge status={iv.status} />
                        </div>
                        <p className="text-[11px] text-muted-foreground">{new Date(iv.scheduledAt).toLocaleString()} · {iv.durationMinutes} min</p>
                        {Array.isArray(iv.feedbackEntries) && iv.feedbackEntries.length > 0 && (
                          <div className="space-y-1 pt-1">
                            {iv.feedbackEntries.map((fb: any, i: number) => (
                              <div key={i} className="rounded bg-muted/40 p-1.5 text-[11px]">
                                <strong>{fb.interviewerName}</strong>: {fb.recommendation} (Score {fb.overallScore ?? '—'}) — {fb.pros || fb.comments || 'Submitted'}
                              </div>
                            ))}
                          </div>
                        )}
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          <select
                            value={feedbackForm.interviewId === iv.id ? feedbackForm.recommendation : 'HIRE'}
                            onChange={(e) => setFeedbackForm({ ...feedbackForm, interviewId: iv.id, recommendation: e.target.value as any })}
                            className="h-7 rounded border border-border bg-card px-2 text-[11px]"
                          >
                            <option value="STRONG_HIRE">Strong hire</option>
                            <option value="HIRE">Hire</option>
                            <option value="NEUTRAL">Neutral</option>
                            <option value="NO_HIRE">No hire</option>
                          </select>
                          <input
                            placeholder="Structured pros / feedback"
                            value={feedbackForm.interviewId === iv.id ? feedbackForm.pros : ''}
                            onChange={(e) => setFeedbackForm({ ...feedbackForm, interviewId: iv.id, pros: e.target.value })}
                            className="h-7 flex-1 rounded border border-border bg-card px-2 text-[11px]"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              void hrmsLifecycleApi
                                .submitInterviewFeedback(wsId!, iv.id, {
                                  overallScore: Number(feedbackForm.overallScore) || 4,
                                  recommendation: feedbackForm.recommendation,
                                  pros: feedbackForm.pros,
                                })
                                .then(loadAll)
                            }
                            className="h-7 rounded bg-foreground px-2.5 text-[11px] text-background"
                          >
                            Submit feedback
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Offers */}
              <div>
                <h4 className="mb-1.5 font-semibold">Offer letters ({activeApp.offers?.length || 0})</h4>
                {(activeApp.offers || []).map((ofr: any) => (
                  <div key={ofr.id} className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-2.5">
                    <div>
                      <p className="font-medium">{ofr.offerNumber} · {ofr.currency} {Number(ofr.annualCtc).toLocaleString('en-IN')}</p>
                      <p className="text-[11px] text-muted-foreground">Joining: {String(ofr.proposedJoiningDate).slice(0, 10)}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <LifecycleStatusBadge status={ofr.status} />
                      <button
                        type="button"
                        onClick={() => void hrmsLifecycleApi.downloadOfferPdf(wsId!, ofr.id, ofr.offerNumber)}
                        className="rounded border border-border px-2 py-0.5 text-[11px]"
                      >
                        PDF
                      </button>
                      {canManage && ['DRAFT', 'PENDING_APPROVAL'].includes(ofr.status) && ofr.createdById !== user?.id && (
                        <button type="button" onClick={() => void hrmsLifecycleApi.actOnOffer(wsId!, ofr.id, { action: 'APPROVE' }).then(loadAll).catch((e: any) => setError(e?.message || 'Failed to approve offer.'))} className="rounded border border-border px-2 py-0.5 text-[11px]">Approve</button>
                      )}
                      {canManage && ['DRAFT', 'PENDING_APPROVAL'].includes(ofr.status) && ofr.createdById === user?.id && (
                        <span className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] text-amber-800">Awaiting checker</span>
                      )}
                      {canManage && ofr.status === 'APPROVED' && (
                        <button type="button" onClick={() => void hrmsLifecycleApi.actOnOffer(wsId!, ofr.id, { action: 'SEND' }).then(loadAll).catch((e: any) => setError(e?.message || 'Failed to send offer.'))} className="rounded border border-border px-2 py-0.5 text-[11px]">Send</button>
                      )}
                      {canManage && ofr.status === 'SENT' && (
                        <button type="button" onClick={() => void hrmsLifecycleApi.actOnOffer(wsId!, ofr.id, { action: 'ACCEPT' }).then(loadAll).catch((e: any) => setError(e?.message || 'Failed to accept offer.'))} className="rounded border border-emerald-300 px-2 py-0.5 text-[11px] text-emerald-700">Mark accepted</button>
                      )}
                      {canManage && ['DRAFT', 'PENDING_APPROVAL', 'SENT'].includes(ofr.status) && (
                        <button type="button" onClick={() => void hrmsLifecycleApi.actOnOffer(wsId!, ofr.id, { action: 'DECLINE' }).then(loadAll).catch((e: any) => setError(e?.message || 'Failed to decline offer.'))} className="rounded border border-rose-300 px-2 py-0.5 text-[11px] text-rose-700">Declined</button>
                      )}
                      {canManage && ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT'].includes(ofr.status) && (
                        <button type="button" onClick={() => void hrmsLifecycleApi.actOnOffer(wsId!, ofr.id, { action: 'WITHDRAW' }).then(loadAll).catch((e: any) => setError(e?.message || 'Failed to withdraw offer.'))} className="rounded border border-border px-2 py-0.5 text-[11px]">Withdraw</button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Communication log */}
              <div>
                <h4 className="mb-1.5 font-semibold flex items-center gap-1.5">
                  <MessageSquare className="h-3.5 w-3.5" /> Communication history
                </h4>
                <div className="flex gap-1.5 mb-2">
                  <input
                    value={commForm.subject}
                    onChange={(e) => setCommForm({ ...commForm, subject: e.target.value })}
                    placeholder="Subject"
                    className="h-7 w-36 rounded border border-border bg-card px-2 text-[11px]"
                  />
                  <input
                    value={commForm.body}
                    onChange={(e) => setCommForm({ ...commForm, body: e.target.value })}
                    placeholder="Add call/email/screening note..."
                    className="h-7 flex-1 rounded border border-border bg-card px-2 text-[11px]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!commForm.subject.trim() || !commForm.body.trim()) return;
                      void hrmsLifecycleApi
                        .addCommunication(wsId!, activeApp.candidate.id, commForm)
                        .then(() => {
                          setCommForm({ channel: 'NOTE', subject: '', body: '' });
                          return loadAll();
                        });
                    }}
                    className="h-7 rounded bg-foreground px-2.5 text-[11px] text-background"
                  >
                    Log
                  </button>
                </div>
                {(activeApp.candidate?.communicationLog || []).slice(0, 5).map((c: any, idx: number) => (
                  <div key={idx} className="mb-1 rounded bg-muted/30 p-2 text-[11px]">
                    <span className="font-medium">[{c.channel}] {c.subject}</span> — {c.body}
                  </div>
                ))}
              </div>
            </div>
          </NativeModalDialog>
        )}

        {/* Create Requisition Modal */}
        <NativeModalDialog open={showReqModal} onClose={() => setShowReqModal(false)} title="New Job Requisition">
          <form onSubmit={handleCreateReq} className="space-y-3 text-xs">
            <input required placeholder="Role title" value={reqForm.title} onChange={(e) => setReqForm({ ...reqForm, title: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3" />
            <div className="grid grid-cols-2 gap-2">
              <input type="number" min={1} placeholder="Vacancies" value={reqForm.vacancyCount} onChange={(e) => setReqForm({ ...reqForm, vacancyCount: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3" />
              <select value={reqForm.workMode} onChange={(e) => setReqForm({ ...reqForm, workMode: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3">
                <option value="ON_SITE">On-site</option>
                <option value="HYBRID">Hybrid</option>
                <option value="REMOTE">Remote</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input type="number" placeholder="Min CTC (optional)" value={reqForm.minSalary} onChange={(e) => setReqForm({ ...reqForm, minSalary: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3" />
              <input type="number" placeholder="Max CTC (optional)" value={reqForm.maxSalary} onChange={(e) => setReqForm({ ...reqForm, maxSalary: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3" />
            </div>
            <textarea rows={3} placeholder="Business justification" value={reqForm.justification} onChange={(e) => setReqForm({ ...reqForm, justification: e.target.value })} className="w-full rounded-lg border border-border bg-card p-2.5" />
            <button type="submit" className="h-9 w-full rounded-lg bg-foreground font-medium text-background">Submit requisition for approval</button>
          </form>
        </NativeModalDialog>

        {/* Create Opening Modal */}
        <NativeModalDialog open={showOpeningModal} onClose={() => setShowOpeningModal(false)} title="Publish Job Opening">
          <form onSubmit={handleCreateOpening} className="space-y-3 text-xs">
            <input required placeholder="Job title" value={openingForm.title} onChange={(e) => setOpeningForm({ ...openingForm, title: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3" />
            <div className="grid grid-cols-2 gap-2">
              <input placeholder="Location" value={openingForm.locationText} onChange={(e) => setOpeningForm({ ...openingForm, locationText: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3" />
              <input type="number" min={1} placeholder="Vacancies" value={openingForm.vacancyCount} onChange={(e) => setOpeningForm({ ...openingForm, vacancyCount: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3" />
            </div>
            <div className="flex items-center justify-between">
              <span className="font-medium">Job description</span>
              <button type="button" disabled={aiLoading || !openingForm.title.trim()} onClick={() => void handleAiJdDraft()} className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 text-[11px] hover:bg-surface-hover disabled:opacity-50">
                <Wand2 className="h-3 w-3" /> {aiLoading ? 'Drafting...' : 'AI Draft JD (Human Review)'}
              </button>
            </div>
            {aiDraft && <p className="rounded bg-amber-50 p-2 text-[11px] text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">{aiDraft.disclaimer}</p>}
            <textarea required rows={4} placeholder="Role responsibilities & expectations" value={openingForm.description} onChange={(e) => setOpeningForm({ ...openingForm, description: e.target.value })} className="w-full rounded-lg border border-border bg-card p-2.5" />
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={openingForm.isPublic} onChange={(e) => setOpeningForm({ ...openingForm, isPublic: e.target.checked })} />
              <span>Publish on optional public careers portal</span>
            </label>
            <button type="submit" className="h-9 w-full rounded-lg bg-foreground font-medium text-background">Publish opening</button>
          </form>
        </NativeModalDialog>

        {/* Add Candidate Modal */}
        <NativeModalDialog open={showCandModal} onClose={() => setShowCandModal(false)} title="Add Candidate to Pipeline">
          <form onSubmit={handleCreateCandidate} className="space-y-3 text-xs">
            <select required value={candForm.openingId} onChange={(e) => setCandForm({ ...candForm, openingId: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3">
              <option value="">Select job opening</option>
              {openings.map((o) => <option key={o.id} value={o.id}>{o.openingCode} — {o.title}</option>)}
            </select>
            <input required placeholder="Candidate full name" value={candForm.fullName} onChange={(e) => setCandForm({ ...candForm, fullName: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3" />
            <div className="grid grid-cols-2 gap-2">
              <input required type="email" placeholder="Email" value={candForm.email} onChange={(e) => setCandForm({ ...candForm, email: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3" />
              <input placeholder="Phone" value={candForm.phone} onChange={(e) => setCandForm({ ...candForm, phone: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input placeholder="Current company" value={candForm.currentCompany} onChange={(e) => setCandForm({ ...candForm, currentCompany: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3" />
              <select value={candForm.source} onChange={(e) => setCandForm({ ...candForm, source: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3">
                <option value="DIRECT">Direct</option>
                <option value="REFERRAL">Referral</option>
                <option value="LINKEDIN">LinkedIn</option>
                <option value="AGENCY">Agency</option>
                <option value="INTERNAL">Internal</option>
              </select>
            </div>
            <input type="file" accept=".pdf,.doc,.docx" onChange={(e) => setResumeFile(e.target.files?.[0] || null)} className="w-full text-[11px]" />
            <button type="submit" className="h-9 w-full rounded-lg bg-foreground font-medium text-background">Add candidate</button>
          </form>
        </NativeModalDialog>

        {/* Schedule Interview Modal */}
        <NativeModalDialog open={showInterviewModal} onClose={() => setShowInterviewModal(false)} title="Schedule Interview">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!wsId || !activeApp) return;
              void hrmsLifecycleApi
                .scheduleInterview(wsId, {
                  applicationId: activeApp.id,
                  stageKey: intForm.stageKey,
                  title: intForm.title,
                  interviewType: intForm.interviewType,
                  scheduledAt: intForm.scheduledAt || new Date(Date.now() + 86_400_000).toISOString(),
                  durationMinutes: Number(intForm.durationMinutes) || 45,
                  meetingLinkOrLocation: intForm.meetingLinkOrLocation || undefined,
                  interviewerEmployeeIds: intForm.interviewerId ? [intForm.interviewerId] : [],
                })
                .then(() => {
                  setShowInterviewModal(false);
                  return loadAll();
                });
            }}
            className="space-y-3 text-xs"
          >
            <input required placeholder="Interview title" value={intForm.title} onChange={(e) => setIntForm({ ...intForm, title: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3" />
            <input required type="datetime-local" value={intForm.scheduledAt} onChange={(e) => setIntForm({ ...intForm, scheduledAt: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3" />
            <select value={intForm.interviewerId} onChange={(e) => setIntForm({ ...intForm, interviewerId: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3">
              <option value="">Assign interviewer (optional)</option>
              {employees.map((emp) => <option key={emp.id} value={emp.id}>{emp.fullName} ({emp.employeeCode})</option>)}
            </select>
            <input placeholder="Meeting URL or room" value={intForm.meetingLinkOrLocation} onChange={(e) => setIntForm({ ...intForm, meetingLinkOrLocation: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-3" />
            <button type="submit" className="h-9 w-full rounded-lg bg-foreground font-medium text-background">Schedule interview</button>
          </form>
        </NativeModalDialog>

        {/* Generate Offer Modal */}
        <NativeModalDialog open={showOfferModal} onClose={() => setShowOfferModal(false)} title="Generate Candidate Offer">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!wsId || !activeApp) return;
              void hrmsLifecycleApi
                .createOffer(wsId, {
                  applicationId: activeApp.id,
                  proposedJoiningDate: offerForm.proposedJoiningDate,
                  annualCtc: Number(offerForm.annualCtc) || 0,
                  currency: offerForm.currency,
                  letterContent: offerForm.letterContent || undefined,
                })
                .then(() => {
                  setShowOfferModal(false);
                  return loadAll();
                });
            }}
            className="space-y-3 text-xs"
          >
            <div className="grid grid-cols-2 gap-2">
              <input required type="date" value={offerForm.proposedJoiningDate} onChange={(e) => setOfferForm({ ...offerForm, proposedJoiningDate: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3" />
              <input required type="number" min={0} placeholder="Annual CTC" value={offerForm.annualCtc} onChange={(e) => setOfferForm({ ...offerForm, annualCtc: e.target.value })} className="h-9 rounded-lg border border-border bg-card px-3" />
            </div>
            <textarea rows={4} placeholder="Custom offer letter content (leave blank to use template)" value={offerForm.letterContent} onChange={(e) => setOfferForm({ ...offerForm, letterContent: e.target.value })} className="w-full rounded-lg border border-border bg-card p-2.5" />
            <button type="submit" className="h-9 w-full rounded-lg bg-foreground font-medium text-background">Generate & submit offer</button>
          </form>
        </NativeModalDialog>
      </div>
    </HrmsShell>
  );
}
