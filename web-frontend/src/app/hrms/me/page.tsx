'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { PolicyReaderDialog } from '@/components/hrms/PolicyReaderDialog';
import Link from 'next/link';
import {
  Bell,
  Briefcase,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Download,
  Eye,
  EyeOff,
  FileEdit,
  FileText,
  GraduationCap,
  Laptop,
  LifeBuoy,
  Receipt,
  Save,
  ShieldAlert,
  Target,
  Wallet,
} from 'lucide-react';
import { EmployeeCodeTag, EmployeeStatusBadge, HrmsShell } from '@/components/hrms/HrmsShell';
import { LifecycleStatusBadge, SectionTabBar } from '@/components/hrms/LifecycleSubNav';
import { NativeModalDialog } from '@/components/hrms/PayrollSubNav';
import { ExpenseReceiptAiPanel } from '@/components/hrms/ExpenseReceiptAiPanel';
import { hrmsApi } from '@/lib/api/hrms.api';
import { hrmsLifecycleApi } from '@/lib/api/hrms-lifecycle.api';
import { hrmsPart05Api } from '@/lib/api/hrms-part05.api';
import { hrmsPayrollApi } from '@/lib/api/hrms-payroll.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

type EssTab = 'overview' | 'profile' | 'time' | 'pay' | 'support';

export default function HrmsSelfServicePortalPage() {
  const { activeWorkspaceId: wsId, hasPermission } = useWorkspace();
  const [tab, setTab] = useState<EssTab>('overview');
  const [revealSalary, setRevealSalary] = useState(false);
  const [portal, setPortal] = useState<any>(null);
  const [leaveTypes, setLeaveTypes] = useState<any[]>([]);
  const [expenseCats, setExpenseCats] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [readingPolicyId, setReadingPolicyId] = useState<string | null>(null);

  // Permitted profile edit state
  const [profileForm, setProfileForm] = useState({
    personalEmail: '',
    phoneNumber: '',
    alternatePhone: '',
    currentAddress: '',
    emergencyName: '',
    emergencyPhone: '',
    emergencyRelation: '',
  });

  // Modals
  const [showCorrectionModal, setShowCorrectionModal] = useState(false);
  const [corrForm, setCorrForm] = useState({
    section: 'EMPLOYMENT' as 'EMPLOYMENT' | 'PERSONAL' | 'BANK' | 'CONFIDENTIAL' | 'TAX',
    fieldKey: 'bankAccountNumber',
    fieldValue: '',
    reason: '',
  });

  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const [leaveForm, setLeaveForm] = useState({
    leaveTypeId: '',
    startDate: new Date().toISOString().slice(0, 10),
    endDate: new Date().toISOString().slice(0, 10),
    reason: '',
  });

  const [showWorkforceModal, setShowWorkforceModal] = useState(false);
  const [wfForm, setWfForm] = useState({
    requestType: 'WORK_FROM_HOME' as 'WORK_FROM_HOME' | 'ON_DUTY' | 'OVERTIME' | 'ATTENDANCE_REGULARIZATION',
    title: 'Work from home request',
    targetDate: new Date().toISOString().slice(0, 10),
    requestedMinutes: '120',
    reason: '',
  });

  const [showTaxModal, setShowTaxModal] = useState(false);
  const [taxForm, setTaxForm] = useState({
    fiscalYear: '2026-27',
    taxRegime: 'NEW_REGIME' as 'NEW_REGIME' | 'OLD_REGIME',
    section80C: '0',
    section80D: '0',
    hraRentAnnual: '0',
    nps80CCD: '0',
  });

  const [showExpenseModal, setShowExpenseModal] = useState(false);
  const [expenseForm, setExpenseForm] = useState({
    categoryId: '',
    title: '',
    amount: '',
    expenseDate: new Date().toISOString().slice(0, 10),
    notes: '',
  });
  const [expenseReceiptFile, setExpenseReceiptFile] = useState<File | null>(null);
  const [expenseAiExtracted, setExpenseAiExtracted] = useState(false);
  const [expenseAiVerified, setExpenseAiVerified] = useState(false);

  const [showTicketModal, setShowTicketModal] = useState(false);
  const [ticketForm, setTicketForm] = useState({
    category: 'GENERAL',
    subject: '',
    description: '',
    priority: 'MEDIUM',
  });

  const [activeFormModal, setActiveFormModal] = useState<any | null>(null);
  const [formAnswers, setFormAnswers] = useState<Record<string, string>>({});

  const loadPortal = useCallback(async () => {
    if (!wsId) return;
    setLoading(true);
    setError(null);
    try {
      const [data, lt, cats] = await Promise.all([
        hrmsPart05Api.getEmployeePortal(wsId, revealSalary),
        hrmsApi.listLeaveTypes(wsId).catch(() => []),
        hrmsPayrollApi.listExpenseCategories(wsId).catch(() => []),
      ]);
      setPortal(data);
      setLeaveTypes(Array.isArray(lt) ? lt : []);
      setExpenseCats(Array.isArray(cats) ? cats : []);

      if (data?.linkedEmployee) {
        const emp = data.linkedEmployee;
        const firstEmg = Array.isArray(emp.emergencyContacts) ? emp.emergencyContacts[0] : null;
        setProfileForm({
          personalEmail: emp.personalEmail || '',
          phoneNumber: emp.phoneNumber || '',
          alternatePhone: emp.alternatePhone || '',
          currentAddress: emp.personalInfo?.currentAddress || '',
          emergencyName: firstEmg?.name || '',
          emergencyPhone: firstEmg?.phone || '',
          emergencyRelation: firstEmg?.relationship || '',
        });
      }
      if (data?.fiscalYear) {
        setTaxForm((f) => ({ ...f, fiscalYear: data.fiscalYear }));
      }
    } catch (e: any) {
      setError(e?.message || 'Unable to load Employee Self-Service portal');
    } finally {
      setLoading(false);
    }
  }, [wsId, revealSalary]);

  useEffect(() => {
    void loadPortal();
  }, [loadPortal]);

  const emp = portal?.linkedEmployee;
  const counts = portal?.actionCounts || {};

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsId || !emp) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await hrmsApi.updateEmployee(wsId, emp.id, {
        personalEmail: profileForm.personalEmail || undefined,
        phoneNumber: profileForm.phoneNumber || undefined,
        alternatePhone: profileForm.alternatePhone || undefined,
        personalInfo: {
          ...(emp.personalInfo || {}),
          currentAddress: profileForm.currentAddress,
        },
        emergencyContacts: profileForm.emergencyName
          ? [
              {
                name: profileForm.emergencyName,
                phone: profileForm.emergencyPhone,
                relationship: profileForm.emergencyRelation || 'Family',
              },
            ]
          : undefined,
      });
      setNotice('Permitted profile fields updated.');
      await loadPortal();
    } catch (err: any) {
      setError(err?.message || 'Could not update profile');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsId) return;
    setBusy(true);
    setError(null);
    try {
      await hrmsPart05Api.createCorrectionRequest(wsId, {
        section: corrForm.section,
        requestedChanges: { [corrForm.fieldKey]: corrForm.fieldValue },
        reason: corrForm.reason,
      });
      setShowCorrectionModal(false);
      setCorrForm({ section: 'EMPLOYMENT', fieldKey: 'designation', fieldValue: '', reason: '' });
      setNotice('Restricted correction request routed to HR for approval.');
      await loadPortal();
    } catch (err: any) {
      setError(err?.message || 'Failed to submit correction request');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsId || !emp) return;
    setBusy(true);
    setError(null);
    try {
      await hrmsApi.applyLeave(wsId, {
        employeeId: emp.id,
        leaveTypeId: leaveForm.leaveTypeId || leaveTypes[0]?.id,
        startDate: leaveForm.startDate,
        endDate: leaveForm.endDate,
        reason: leaveForm.reason,
      });
      setShowLeaveModal(false);
      setNotice('Leave request submitted.');
      await loadPortal();
    } catch (err: any) {
      setError(err?.message || 'Failed to submit leave request');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitWorkforce = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsId || !emp) return;
    setBusy(true);
    setError(null);
    try {
      await hrmsApi.createWorkforceRequest(wsId, {
        employeeId: emp.id,
        requestType: wfForm.requestType,
        title: wfForm.title,
        targetDate: wfForm.targetDate,
        requestedMinutes: wfForm.requestType === 'OVERTIME' ? Number(wfForm.requestedMinutes || 60) : undefined,
        reason: wfForm.reason,
      });
      setShowWorkforceModal(false);
      setNotice('Request submitted to your approval chain.');
      await loadPortal();
    } catch (err: any) {
      setError(err?.message || 'Failed to submit request');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitTax = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsId) return;
    setBusy(true);
    setError(null);
    try {
      await hrmsPart05Api.upsertTaxDeclaration(wsId, {
        fiscalYear: taxForm.fiscalYear,
        taxRegime: taxForm.taxRegime,
        declarationsJson: {
          section80C: Number(taxForm.section80C || 0),
          section80D: Number(taxForm.section80D || 0),
          hraRentAnnual: Number(taxForm.hraRentAnnual || 0),
          nps80CCD: Number(taxForm.nps80CCD || 0),
        },
        submitNow: true,
      });
      setShowTaxModal(false);
      setNotice(`Tax declaration for FY ${taxForm.fiscalYear} submitted for payroll verification.`);
      await loadPortal();
    } catch (err: any) {
      setError(err?.message || 'Failed to save tax declaration');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsId) return;
    if (expenseAiExtracted && !expenseAiVerified) {
      setError('Review and confirm the AI-extracted receipt fields before submitting.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await hrmsPayrollApi.createExpenseClaim(
        wsId,
        {
          categoryId: expenseForm.categoryId || expenseCats[0]?.id,
          title: expenseForm.title,
          amount: Number(expenseForm.amount || 0),
          expenseDate: expenseForm.expenseDate,
          notes: expenseForm.notes,
        },
        expenseReceiptFile,
      );
      setShowExpenseModal(false);
      setExpenseReceiptFile(null);
      setExpenseAiExtracted(false);
      setExpenseAiVerified(false);
      setExpenseForm({ categoryId: '', title: '', amount: '', expenseDate: new Date().toISOString().slice(0, 10), notes: '' });
      setNotice('Expense claim submitted for approval.');
      await loadPortal();
    } catch (err: any) {
      setError(err?.message || 'Failed to submit expense claim');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsId) return;
    setBusy(true);
    setError(null);
    try {
      await hrmsLifecycleApi.createTicket(wsId, ticketForm);
      setShowTicketModal(false);
      setTicketForm({ category: 'GENERAL', subject: '', description: '', priority: 'MEDIUM' });
      setNotice('HR support ticket opened.');
      await loadPortal();
    } catch (err: any) {
      setError(err?.message || 'Failed to create HR support ticket');
    } finally {
      setBusy(false);
    }
  };

  const handleAcknowledgeDoc = async (docId: string) => {
    if (!wsId) return;
    try {
      await hrmsApi.acknowledgeDocument(wsId, docId, 'Acknowledged via Self-Service portal');
      setNotice('Document acknowledged.');
      await loadPortal();
    } catch (err: any) {
      setError(err?.message || 'Could not acknowledge document');
    }
  };

  const handleAcknowledgeAsset = async (assignmentId: string) => {
    if (!wsId) return;
    try {
      await hrmsLifecycleApi.acknowledgeAsset(wsId, assignmentId);
      setNotice('Asset receipt acknowledged.');
      await loadPortal();
    } catch (err: any) {
      setError(err?.message || 'Could not acknowledge asset');
    }
  };

  const handleCompleteOnboardingTask = async (taskId: string) => {
    if (!wsId) return;
    try {
      await hrmsLifecycleApi.updateOnboardingTask(wsId, taskId, { status: 'COMPLETED' });
      setNotice('Onboarding checklist item marked complete.');
      await loadPortal();
    } catch (err: any) {
      setError(err?.message || 'Could not update onboarding task');
    }
  };

  const handleSubmitCustomForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsId || !activeFormModal) return;
    setBusy(true);
    try {
      await hrmsPart05Api.submitCustomForm(wsId, activeFormModal.id, formAnswers);
      setActiveFormModal(null);
      setFormAnswers({});
      setNotice('Form submitted.');
      await loadPortal();
    } catch (err: any) {
      setError(err?.message || 'Could not submit form');
    } finally {
      setBusy(false);
    }
  };

  return (
    <HrmsShell
      title="My HR Portal"
      subtitle="Personal employee workspace for profile details, leave and attendance requests, payslips, tax declarations, assets, and reviews."
      subscriptionState={portal?.subscription}
      actions={
        emp ? (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowLeaveModal(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover"
            >
              <CalendarClock className="h-3.5 w-3.5" /> Request leave
            </button>
            <button
              type="button"
              onClick={() => setShowWorkforceModal(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover"
            >
              <Briefcase className="h-3.5 w-3.5" /> WFH / OT / Correction
            </button>
            <button
              type="button"
              onClick={() => setShowExpenseModal(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-foreground px-3 text-xs font-medium text-background transition-colors hover:opacity-90"
            >
              <Receipt className="h-3.5 w-3.5" /> Submit expense
            </button>
          </div>
        ) : undefined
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

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-24 animate-pulse rounded-xl border border-border bg-card" />
          ))}
        </div>
      ) : !emp ? (
        <div className="rounded-xl border border-border bg-surface p-6 text-sm text-muted-foreground">
          {portal?.message || 'Your workspace account is not linked to an HRMS employee profile yet.'}
        </div>
      ) : (
        <div className="space-y-6">
          {/* Identity & quick KPIs */}
          <div className="rounded-xl border border-border bg-card p-5">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <EmployeeCodeTag code={emp.employeeCode} />
                  <h2 className="text-base font-semibold text-foreground">{emp.fullName}</h2>
                  <EmployeeStatusBadge status={emp.status} />
                </div>
                <p className="text-xs text-muted-foreground">
                  {emp.designation || 'Team member'}
                  {emp.department?.name ? ` · ${emp.department.name}` : ''}
                  {emp.branch?.name ? ` · ${emp.branch.name}` : ''}
                  {emp.primaryManager?.fullName ? ` · Reports to ${emp.primaryManager.fullName}` : ''}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg border border-border bg-surface px-3 py-2">
                  <p className="text-[11px] text-muted-foreground">Pending policies</p>
                  <p className="text-base font-semibold tabular-nums">{counts.pendingPolicies ?? 0}</p>
                </div>
                <div className="rounded-lg border border-border bg-surface px-3 py-2">
                  <p className="text-[11px] text-muted-foreground">Docs to ack</p>
                  <p className="text-base font-semibold tabular-nums">{counts.pendingDocuments ?? 0}</p>
                </div>
                <div className="rounded-lg border border-border bg-surface px-3 py-2">
                  <p className="text-[11px] text-muted-foreground">Pending reviews</p>
                  <p className="text-base font-semibold tabular-nums">{counts.pendingSelfReviews ?? 0}</p>
                </div>
                <div className="rounded-lg border border-border bg-surface px-3 py-2">
                  <p className="text-[11px] text-muted-foreground">Open trainings</p>
                  <p className="text-base font-semibold tabular-nums">{counts.pendingTrainings ?? 0}</p>
                </div>
              </div>
            </div>
          </div>

          <SectionTabBar
            label="Self-service sections"
            active={tab}
            onSelect={(v: string) => setTab(v as EssTab)}
            tabs={[
              { id: 'overview', label: 'Overview & tasks' },
              { id: 'profile', label: 'Profile & corrections' },
              { id: 'time', label: 'Leave & time' },
              { id: 'pay', label: 'Pay, payslips & tax' },
              { id: 'support', label: 'Expenses, assets & support' },
            ]}
          />

          {/* OVERVIEW TAB */}
          {tab === 'overview' && (
            <div className="grid gap-5 lg:grid-cols-3">
              <div className="space-y-4 lg:col-span-2">
                {/* Pending Acknowledgments */}
                <section className="rounded-xl border border-border bg-card p-5 space-y-3">
                  <h3 className="text-sm font-semibold text-foreground">Action items & acknowledgments</h3>
                  {portal.pendingPolicies?.length === 0 &&
                  portal.documents?.filter((d: any) => d.requiresAcknowledgment && !d.acknowledgedAt).length === 0 &&
                  portal.assignedAssets?.filter((a: any) => a.assignments?.[0] && !a.assignments[0].acknowledgedAt).length === 0 ? (
                    <p className="text-xs text-muted-foreground">All assigned policies, documents, and assets are acknowledged.</p>
                  ) : (
                    <div className="divide-y divide-border">
                      {(portal.pendingPolicies || []).map((p: any) => (
                        <div key={p.id} className="flex items-center justify-between gap-3 py-2.5">
                          <div>
                            <p className="text-xs font-medium text-foreground">{p.title}</p>
                            <p className="text-[11px] text-muted-foreground">Policy v{p.version} · {p.category}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setReadingPolicyId(p.id)}
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-surface px-2.5 text-xs font-medium transition-colors hover:bg-surface-hover"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" /> Read and acknowledge
                          </button>
                        </div>
                      ))}
                      {(portal.documents || [])
                        .filter((d: any) => d.requiresAcknowledgment && !d.acknowledgedAt)
                        .map((d: any) => (
                          <div key={d.id} className="flex items-center justify-between gap-3 py-2.5">
                            <div>
                              <p className="text-xs font-medium text-foreground">{d.title}</p>
                              <p className="text-[11px] text-muted-foreground">Document · {d.category}</p>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleAcknowledgeDoc(d.id)}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-surface px-2.5 text-xs font-medium transition-colors hover:bg-surface-hover"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" /> Sign off
                            </button>
                          </div>
                        ))}
                      {(portal.assignedAssets || [])
                        .filter((a: any) => a.assignments?.[0] && !a.assignments[0].acknowledgedAt)
                        .map((a: any) => (
                          <div key={a.id} className="flex items-center justify-between gap-3 py-2.5">
                            <div>
                              <p className="text-xs font-medium text-foreground">{a.name} ({a.assetTag})</p>
                              <p className="text-[11px] text-muted-foreground">Assigned asset receipt</p>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleAcknowledgeAsset(a.assignments[0].id)}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-surface px-2.5 text-xs font-medium transition-colors hover:bg-surface-hover"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" /> Confirm receipt
                            </button>
                          </div>
                        ))}
                    </div>
                  )}
                </section>

                {/* Onboarding, Performance & Training */}
                <div className="grid gap-4 sm:grid-cols-2">
                  <section className="rounded-xl border border-border bg-card p-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                        <Target className="h-4 w-4 text-muted-foreground" /> Goals & reviews
                      </h3>
                      <Link href="/hrms/performance" className="text-xs text-muted-foreground hover:text-foreground">
                        Open performance
                      </Link>
                    </div>
                    {(portal.reviews || []).slice(0, 3).map((r: any) => (
                      <div key={r.id} className="flex items-center justify-between rounded-lg border border-border bg-surface px-3 py-2">
                        <div>
                          <p className="text-xs font-medium text-foreground">{r.cycle?.name || 'Review'}</p>
                          <p className="text-[11px] text-muted-foreground">Status: {r.status}</p>
                        </div>
                        <LifecycleStatusBadge status={r.status} />
                      </div>
                    ))}
                    {(portal.goals || []).slice(0, 3).map((g: any) => (
                      <div key={g.id} className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="truncate font-medium text-foreground">{g.title}</span>
                          <span className="tabular-nums text-muted-foreground">{g.progressPct ?? 0}%</span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                          <div className="h-full bg-foreground" style={{ width: `${Math.min(100, g.progressPct ?? 0)}%` }} />
                        </div>
                      </div>
                    ))}
                    {!(portal.reviews?.length || portal.goals?.length) && (
                      <p className="text-xs text-muted-foreground">No active review cycles or goals assigned.</p>
                    )}
                  </section>

                  <section className="rounded-xl border border-border bg-card p-5 space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                        <GraduationCap className="h-4 w-4 text-muted-foreground" /> Onboarding & training
                      </h3>
                      <Link href="/hrms/learning" className="text-xs text-muted-foreground hover:text-foreground">
                        Learning catalog
                      </Link>
                    </div>
                    {(portal.onboardingPlans || [])
                      .flatMap((p: any) => p.tasks || [])
                      .filter((t: any) => t.status !== 'COMPLETED' && t.status !== 'SKIPPED')
                      .slice(0, 4)
                      .map((t: any) => (
                        <div key={t.id} className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 py-2">
                          <div className="min-w-0">
                            <p className="truncate text-xs font-medium text-foreground">{t.title}</p>
                            <p className="text-[11px] text-muted-foreground">Onboarding · {t.phase}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleCompleteOnboardingTask(t.id)}
                            className="shrink-0 rounded-md border border-border px-2 py-1 text-[11px] font-medium hover:bg-surface-hover"
                          >
                            Done
                          </button>
                        </div>
                      ))}
                    {(portal.enrollments || []).slice(0, 4).map((e: any) => (
                      <div key={e.id} className="flex items-center justify-between rounded-lg border border-border bg-surface px-3 py-2">
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-foreground">{e.program?.title}</p>
                          <p className="text-[11px] text-muted-foreground tabular-nums">{e.progressPct ?? 0}% complete</p>
                        </div>
                        <LifecycleStatusBadge status={e.status} />
                      </div>
                    ))}
                  </section>
                </div>

                {/* Custom HR Forms */}
                {portal.customForms?.length > 0 && (
                  <section className="rounded-xl border border-border bg-card p-5 space-y-3">
                    <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                      <ClipboardList className="h-4 w-4 text-muted-foreground" /> HR forms & declarations
                    </h3>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {portal.customForms.map((f: any) => (
                        <div key={f.id} className="flex items-center justify-between rounded-lg border border-border bg-surface p-3">
                          <div className="min-w-0">
                            <p className="truncate text-xs font-medium text-foreground">{f.title}</p>
                            <p className="text-[11px] text-muted-foreground">{f.formType} {f.isMandatory ? '· Mandatory' : ''}</p>
                          </div>
                          {f.submitted ? (
                            <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">Submitted</span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setActiveFormModal(f);
                                setFormAnswers({});
                              }}
                              className="rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium hover:bg-surface-hover"
                            >
                              Fill form
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </section>
                )}
              </div>

              {/* Right Column: Notifications */}
              <aside className="rounded-xl border border-border bg-card p-5 space-y-3">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                  <Bell className="h-4 w-4 text-muted-foreground" /> Recent notifications
                </h3>
                {(portal.notifications || []).length === 0 ? (
                  <p className="text-xs text-muted-foreground">No recent notifications.</p>
                ) : (
                  <ul className="divide-y divide-border">
                    {portal.notifications.map((n: any) => (
                      <li key={n.id} className="py-2.5 space-y-0.5">
                        <p className="text-xs font-medium text-foreground">{n.title}</p>
                        <p className="text-[11px] text-muted-foreground line-clamp-2">{n.message}</p>
                        <p className="text-[10px] text-muted-foreground tabular-nums">
                          {new Date(n.createdAt).toLocaleDateString()}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </aside>
            </div>
          )}

          {/* PROFILE & CORRECTIONS TAB */}
          {tab === 'profile' && (
            <div className="grid gap-5 lg:grid-cols-3">
              <form onSubmit={handleSaveProfile} className="rounded-xl border border-border bg-card p-5 space-y-4 lg:col-span-2">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">Permitted self-service details</h3>
                    <p className="text-xs text-muted-foreground">
                      Changes to restricted employment, bank, or confidential records must go through HR verification.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowCorrectionModal(true)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium transition-colors hover:bg-surface-hover"
                  >
                    <ShieldAlert className="h-3.5 w-3.5" /> Request restricted change
                  </button>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="ess-personal-email" className="block text-xs font-medium text-muted-foreground">Personal email</label>
                    <input
                      id="ess-personal-email"
                      type="email"
                      value={profileForm.personalEmail}
                      onChange={(e) => setProfileForm((f) => ({ ...f, personalEmail: e.target.value }))}
                      className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="ess-phone" className="block text-xs font-medium text-muted-foreground">Phone number</label>
                    <input
                      id="ess-phone"
                      type="text"
                      value={profileForm.phoneNumber}
                      onChange={(e) => setProfileForm((f) => ({ ...f, phoneNumber: e.target.value }))}
                      className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="ess-alt-phone" className="block text-xs font-medium text-muted-foreground">Alternate phone</label>
                    <input
                      id="ess-alt-phone"
                      type="text"
                      value={profileForm.alternatePhone}
                      onChange={(e) => setProfileForm((f) => ({ ...f, alternatePhone: e.target.value }))}
                      className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="ess-address" className="block text-xs font-medium text-muted-foreground">Current address</label>
                    <input
                      id="ess-address"
                      type="text"
                      value={profileForm.currentAddress}
                      onChange={(e) => setProfileForm((f) => ({ ...f, currentAddress: e.target.value }))}
                      className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm"
                    />
                  </div>
                </div>

                <div className="border-t border-border pt-3">
                  <p className="mb-2 text-xs font-medium text-foreground">Emergency contact</p>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <label htmlFor="ess-emg-name" className="block text-xs text-muted-foreground">Contact name</label>
                      <input
                        id="ess-emg-name"
                        type="text"
                        value={profileForm.emergencyName}
                        onChange={(e) => setProfileForm((f) => ({ ...f, emergencyName: e.target.value }))}
                        className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="ess-emg-phone" className="block text-xs text-muted-foreground">Contact phone</label>
                      <input
                        id="ess-emg-phone"
                        type="text"
                        value={profileForm.emergencyPhone}
                        onChange={(e) => setProfileForm((f) => ({ ...f, emergencyPhone: e.target.value }))}
                        className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm"
                      />
                    </div>
                    <div>
                      <label htmlFor="ess-emg-rel" className="block text-xs text-muted-foreground">Relationship</label>
                      <input
                        id="ess-emg-rel"
                        type="text"
                        value={profileForm.emergencyRelation}
                        onChange={(e) => setProfileForm((f) => ({ ...f, emergencyRelation: e.target.value }))}
                        className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-foreground px-4 text-xs font-medium text-background transition-colors hover:opacity-90 disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" /> Save permitted changes
                  </button>
                </div>
              </form>

              <section className="rounded-xl border border-border bg-card p-5 space-y-3">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                  <FileEdit className="h-4 w-4 text-muted-foreground" /> Restricted correction history
                </h3>
                {(portal.correctionRequests || []).length === 0 ? (
                  <p className="text-xs text-muted-foreground">No correction requests submitted yet.</p>
                ) : (
                  <div className="space-y-2.5">
                    {portal.correctionRequests.map((c: any) => (
                      <div key={c.id} className="rounded-lg border border-border bg-surface p-3 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-medium text-foreground">{c.requestNumber}</span>
                          <LifecycleStatusBadge status={c.status} />
                        </div>
                        <p className="text-xs font-medium text-foreground">
                          {c.section} {c.hasEncryptedPayload ? '(encrypted payload)' : ''}
                        </p>
                        <p className="text-[11px] text-muted-foreground">{c.reason}</p>
                        {c.reviewNotes && <p className="text-[11px] text-foreground">HR note: {c.reviewNotes}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* LEAVE & TIME TAB */}
          {tab === 'time' && (
            <div className="space-y-5">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {(portal.leaveBalances || []).map((b: any) => {
                  const avail = Number(b.allocated || 0) + Number(b.accrued || 0) + Number(b.carriedForward || 0) + Number(b.adjusted || 0) - Number(b.used || 0) - Number(b.pending || 0) - Number(b.expired || 0) - Number(b.encashed || 0);
                  return (
                    <div key={b.id} className="rounded-xl border border-border bg-card p-4">
                      <p className="text-xs font-medium text-muted-foreground">{b.leaveType?.name || 'Leave'}</p>
                      <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">{avail.toFixed(1)}</p>
                      <p className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                        Used {b.used} · Pending {b.pending}
                      </p>
                    </div>
                  );
                })}
              </div>

              {portal.attendanceSummary && (
                <div className="rounded-xl border border-border bg-card p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-foreground">
                      Attendance &amp; Leave Projection ({portal.attendanceSummary.currentPeriodKey || portal.currentPeriodStatus?.periodKey || 'Current cycle'})
                    </h3>
                    <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted-foreground">
                      <span>Basis: {String(portal.attendanceSummary.lopDayBasis || 'CALENDAR_DAYS').replace(/_/g, ' ')}</span>
                      {portal.currentPeriodStatus && (
                        <span>
                          · {portal.currentPeriodStatus.status} (v{portal.currentPeriodStatus.version})
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-6 text-xs">
                    {[
                      { label: 'Payable / LOP', val: `${portal.attendanceSummary.payableDays ?? 0} / ${portal.attendanceSummary.lopDays ?? 0}d` },
                      { label: 'Late deduction', val: `${portal.attendanceSummary.lateDeductionDays ?? 0}d` },
                      { label: 'Worked hrs', val: `${(Number(portal.attendanceSummary.totalWorkMinutes || 0) / 60).toFixed(1)}h` },
                      { label: 'Approved OT', val: `${(Number(portal.attendanceSummary.approvedOvertimeMinutes || 0) / 60).toFixed(1)}h` },
                      { label: 'Allowances', val: Number(portal.attendanceSummary.allowances?.totalAmount || 0).toLocaleString() },
                      {
                        label: 'Comp-Off active',
                        val: `${portal.compOffSummary?.activeDays ?? 0}d`,
                      },
                    ].map((s) => (
                      <div key={s.label} className="rounded-lg border border-border bg-surface p-3">
                        <p className="text-muted-foreground">{s.label}</p>
                        <p className="mt-1 font-mono text-base font-semibold text-foreground tabular-nums">{s.val}</p>
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <span>
                      OT Breakdown (WD/WK/HL/NG):{' '}
                      {(Number(portal.attendanceSummary.overtimeBreakdown?.weekdayMinutes || 0) / 60).toFixed(1)} /{' '}
                      {(Number(portal.attendanceSummary.overtimeBreakdown?.weekendMinutes || 0) / 60).toFixed(1)} /{' '}
                      {(Number(portal.attendanceSummary.overtimeBreakdown?.holidayMinutes || 0) / 60).toFixed(1)} /{' '}
                      {(Number(portal.attendanceSummary.overtimeBreakdown?.nightMinutes || 0) / 60).toFixed(1)}h
                      {portal.compOffSummary?.nextExpiryDate ? ` · Comp-off next expiry ${portal.compOffSummary.nextExpiryDate} (${portal.compOffSummary.nextExpiringDays}d)` : ''}
                    </span>
                    {(portal.leaveAttendanceConflicts || []).length > 0 && (
                      <span className="font-medium text-amber-600 dark:text-amber-400">
                        {portal.leaveAttendanceConflicts.length} leave-attendance overlap notice(s)
                      </span>
                    )}
                  </div>
                </div>
              )}

              <div className="grid gap-5 lg:grid-cols-2">
                <section className="rounded-xl border border-border bg-card p-5 space-y-3">
                  <h3 className="text-sm font-semibold text-foreground">Recent leave requests</h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-border text-muted-foreground">
                        <tr>
                          <th className="pb-2 font-medium">Dates</th>
                          <th className="pb-2 font-medium">Days</th>
                          <th className="pb-2 font-medium">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {(portal.recentLeaves || []).map((l: any) => (
                          <tr key={l.id}>
                            <td className="py-2 tabular-nums">
                              {String(l.startDate).slice(0, 10)} → {String(l.endDate).slice(0, 10)}
                            </td>
                            <td className="py-2 tabular-nums">{l.workingDaysCount ?? l.totalDays ?? 1}</td>
                            <td className="py-2"><LifecycleStatusBadge status={l.status} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>

                <section className="rounded-xl border border-border bg-card p-5 space-y-3">
                  <h3 className="text-sm font-semibold text-foreground">WFH, overtime & regularization</h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-border text-muted-foreground">
                        <tr>
                          <th className="pb-2 font-medium">Type</th>
                          <th className="pb-2 font-medium">Target date</th>
                          <th className="pb-2 font-medium">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {(portal.workforceRequests || []).map((w: any) => (
                          <tr key={w.id}>
                            <td className="py-2 font-medium">{w.requestType.replace(/_/g, ' ')}</td>
                            <td className="py-2 tabular-nums">{w.targetDate ? String(w.targetDate).slice(0, 10) : '—'}</td>
                            <td className="py-2"><LifecycleStatusBadge status={w.status} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>
            </div>
          )}

          {/* PAY, PAYSLIPS & TAX TAB */}
          {tab === 'pay' && (
            <div className="space-y-5">
              <div className="rounded-xl border border-border bg-card p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                      <Wallet className="h-4 w-4 text-muted-foreground" /> Active compensation package
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      Masked by default to protect shoulder-surfing privacy.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setRevealSalary((v) => !v)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium hover:bg-surface-hover"
                    >
                      {revealSalary ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      {revealSalary ? 'Mask amounts' : 'Reveal amounts'}
                    </button>
                    {portal.compensationSummary && wsId && (
                      <button
                        type="button"
                        onClick={() => void hrmsPayrollApi.downloadCompensationLetterPdf(wsId, emp.id, portal.compensationSummary.id)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium hover:bg-surface-hover"
                      >
                        <Download className="h-3.5 w-3.5" /> Compensation letter PDF
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowTaxModal(true)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-foreground px-3 text-xs font-medium text-background hover:opacity-90"
                    >
                      <FileText className="h-3.5 w-3.5" /> Tax declaration
                    </button>
                  </div>
                </div>

                {portal.compensationSummary ? (
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="rounded-lg border border-border bg-surface p-3.5">
                      <p className="text-[11px] text-muted-foreground">Annual CTC ({portal.compensationSummary.currency})</p>
                      <p className="mt-1 text-lg font-semibold tabular-nums">{portal.compensationSummary.annualCtc}</p>
                    </div>
                    <div className="rounded-lg border border-border bg-surface p-3.5">
                      <p className="text-[11px] text-muted-foreground">Monthly gross</p>
                      <p className="mt-1 text-lg font-semibold tabular-nums">{portal.compensationSummary.monthlyGross}</p>
                    </div>
                    <div className="rounded-lg border border-border bg-surface p-3.5">
                      <p className="text-[11px] text-muted-foreground">Estimated monthly net</p>
                      <p className="mt-1 text-lg font-semibold tabular-nums">{portal.compensationSummary.monthlyNetEstimate}</p>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">No active compensation record assigned yet.</p>
                )}
              </div>

              {portal.attendanceSummary && (
                <div className="rounded-xl border border-border bg-card p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-foreground">
                      Payable attendance &amp; retro inputs ({portal.attendanceSummary.currentPeriodKey || portal.currentPeriodStatus?.periodKey || 'Current'})
                    </h3>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {portal.attendanceSummary.periodClosingStatus || portal.currentPeriodStatus?.status || 'OPEN'} · Payable{' '}
                      {portal.attendanceSummary.payableDays ?? 0}d / LOP {portal.attendanceSummary.lopDays ?? 0}d
                    </span>
                  </div>
                  {(portal.retroAdjustments || []).length > 0 ? (
                    <div className="space-y-1.5 text-xs">
                      <p className="font-medium text-muted-foreground">Pending / recent retro attendance adjustments</p>
                      {portal.retroAdjustments.slice(0, 5).map((ra: any) => (
                        <div key={ra.id} className="flex items-center justify-between rounded-lg border border-border bg-surface px-3 py-2">
                          <span>{ra.targetPeriodKey} · {ra.reason}</span>
                          <span className="font-mono tabular-nums">
                            {ra.deltaPayableDays >= 0 ? `+${ra.deltaPayableDays}` : ra.deltaPayableDays}d · {ra.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      Approved overtime ({(Number(portal.attendanceSummary.approvedOvertimeMinutes || 0) / 60).toFixed(1)}h) and allowances (
                      {Number(portal.attendanceSummary.allowances?.totalAmount || 0).toLocaleString()}) feed directly into finalized payslips.
                    </p>
                  )}
                </div>
              )}

              <div className="grid gap-5 lg:grid-cols-2">
                <section className="rounded-xl border border-border bg-card p-5 space-y-3">
                  <h3 className="text-sm font-semibold text-foreground">Published payslips</h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-border text-muted-foreground">
                        <tr>
                          <th className="pb-2 font-medium">Period</th>
                          <th className="pb-2 font-medium">Run</th>
                          <th className="pb-2 font-medium">Payslip #</th>
                          <th className="pb-2 font-medium">Net pay</th>
                          <th className="pb-2 text-right font-medium">PDF</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {(portal.payslips || []).map((ps: any) => (
                          <tr key={ps.id}>
                            <td className="py-2 font-mono tabular-nums">{ps.periodKey}</td>
                            <td className="py-2">
                              <span className="font-mono text-[11px]">{ps.runNumber || ps.payrollRun?.runNumber || '—'}</span>
                              {(ps.runType || ps.payrollRun?.runType) && (
                                <span className="ml-1 rounded border border-border px-1 py-0.5 text-[10px] text-muted-foreground">
                                  {String(ps.runType || ps.payrollRun?.runType).replace(/_/g, ' ')}
                                </span>
                              )}
                              {(ps.isReversed || ps.runStatus === 'REVERSED' || ps.payrollRun?.status === 'REVERSED') && (
                                <span className="ml-1 rounded bg-destructive/10 px-1 py-0.5 text-[10px] text-destructive">
                                  Reversed
                                </span>
                              )}
                            </td>
                            <td className="py-2 font-mono">{ps.payslipNumber}</td>
                            <td className="py-2 tabular-nums">
                              {revealSalary ? `${ps.currency} ${Number(ps.netPay).toLocaleString()}` : `${ps.currency} ••••••`}
                            </td>
                            <td className="py-2 text-right">
                              <button
                                type="button"
                                onClick={() => wsId && void hrmsPayrollApi.downloadPayslipPdf(wsId, ps.id, ps.payslipNumber)}
                                className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 text-[11px] hover:bg-surface-hover"
                              >
                                <Download className="h-3 w-3" /> PDF
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>

                <section className="rounded-xl border border-border bg-card p-5 space-y-3">
                  <h3 className="text-sm font-semibold text-foreground">Tax declarations</h3>
                  {(portal.taxDeclarations || []).length === 0 ? (
                    <p className="text-xs text-muted-foreground">No fiscal-year declarations submitted yet.</p>
                  ) : (
                    <div className="space-y-2.5">
                      {portal.taxDeclarations.map((td: any) => (
                        <div key={td.id} className="rounded-lg border border-border bg-surface p-3 space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-mono text-xs font-semibold">FY {td.fiscalYear} · {td.taxRegime.replace(/_/g, ' ')}</span>
                            <LifecycleStatusBadge status={td.status} />
                          </div>
                          <p className="text-xs text-muted-foreground tabular-nums">
                            Declared: {Number(td.totalDeclaredAmount).toLocaleString()}
                            {td.verifiedAmount !== null && td.verifiedAmount !== undefined
                              ? ` · Verified: ${Number(td.verifiedAmount).toLocaleString()}`
                              : ''}
                          </p>
                          {td.reviewerNotes && <p className="text-[11px] text-foreground">Reviewer: {td.reviewerNotes}</p>}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}

          {/* EXPENSES, ASSETS & SUPPORT TAB */}
          {tab === 'support' && (
            <div className="grid gap-5 lg:grid-cols-3">
              <section className="rounded-xl border border-border bg-card p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                    <Receipt className="h-4 w-4 text-muted-foreground" /> Expense claims
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowExpenseModal(true)}
                    className="rounded-md border border-border px-2 py-1 text-xs font-medium hover:bg-surface-hover"
                  >
                    New claim
                  </button>
                </div>
                {(portal.expenses || []).map((ex: any) => (
                  <div key={ex.id} className="flex items-center justify-between rounded-lg border border-border bg-surface px-3 py-2">
                    <div>
                      <p className="text-xs font-medium text-foreground">{ex.title}</p>
                      <p className="text-[11px] text-muted-foreground tabular-nums">
                        {ex.currency || 'INR'} {Number(ex.amount).toLocaleString()}
                      </p>
                    </div>
                    <LifecycleStatusBadge status={ex.status} />
                  </div>
                ))}
              </section>

              <section className="rounded-xl border border-border bg-card p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                    <LifeBuoy className="h-4 w-4 text-muted-foreground" /> HR support tickets
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowTicketModal(true)}
                    className="rounded-md border border-border px-2 py-1 text-xs font-medium hover:bg-surface-hover"
                  >
                    Open ticket
                  </button>
                </div>
                {(portal.tickets || []).map((t: any) => (
                  <div key={t.id} className="flex items-center justify-between rounded-lg border border-border bg-surface px-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-foreground">{t.subject}</p>
                      <p className="font-mono text-[11px] text-muted-foreground">{t.ticketNumber}</p>
                    </div>
                    <LifecycleStatusBadge status={t.status} />
                  </div>
                ))}
              </section>

              <section className="rounded-xl border border-border bg-card p-5 space-y-3">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                  <Laptop className="h-4 w-4 text-muted-foreground" /> Assigned assets & documents
                </h3>
                {(portal.assignedAssets || []).map((a: any) => (
                  <div key={a.id} className="flex items-center justify-between rounded-lg border border-border bg-surface px-3 py-2">
                    <div>
                      <p className="text-xs font-medium text-foreground">{a.name}</p>
                      <p className="font-mono text-[11px] text-muted-foreground">{a.assetTag}</p>
                    </div>
                    <LifecycleStatusBadge status={a.status} />
                  </div>
                ))}
                {(portal.documents || []).slice(0, 6).map((d: any) => (
                  <div key={d.id} className="flex items-center justify-between rounded-lg border border-border bg-surface px-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-foreground">{d.title}</p>
                      <p className="text-[11px] text-muted-foreground">{d.category}</p>
                    </div>
                    <span className="text-[11px] text-muted-foreground">v{d.currentVersion}</span>
                  </div>
                ))}
              </section>
            </div>
          )}
        </div>
      )}

      {/* Restricted Correction Modal */}
      <NativeModalDialog open={showCorrectionModal} onClose={() => setShowCorrectionModal(false)} title="Request restricted profile correction">
        <form onSubmit={handleSubmitCorrection} className="space-y-3">
          <div>
            <label htmlFor="corr-sec" className="block text-xs font-medium text-muted-foreground">Section</label>
            <select
              id="corr-sec"
              value={corrForm.section}
              onChange={(e) => setCorrForm((f) => ({ ...f, section: e.target.value as any }))}
              className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm"
            >
              <option value="EMPLOYMENT">Employment details</option>
              <option value="PERSONAL">Legal / identity details</option>
              <option value="BANK">Bank account details (encrypted)</option>
              <option value="CONFIDENTIAL">Confidential HR record (encrypted)</option>
              <option value="TAX">Tax identifier</option>
            </select>
          </div>
          <div>
            <label htmlFor="corr-key" className="block text-xs font-medium text-muted-foreground">Field to correct</label>
            <input
              id="corr-key"
              required
              value={corrForm.fieldKey}
              onChange={(e) => setCorrForm((f) => ({ ...f, fieldKey: e.target.value }))}
              placeholder="e.g. bankAccountNumber, ifscCode, designation, fullName"
              className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm"
            />
          </div>
          <div>
            <label htmlFor="corr-val" className="block text-xs font-medium text-muted-foreground">Requested new value</label>
            <input
              id="corr-val"
              required
              value={corrForm.fieldValue}
              onChange={(e) => setCorrForm((f) => ({ ...f, fieldValue: e.target.value }))}
              className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm"
            />
          </div>
          <div>
            <label htmlFor="corr-reason" className="block text-xs font-medium text-muted-foreground">Reason</label>
            <textarea
              id="corr-reason"
              required
              rows={2}
              value={corrForm.reason}
              onChange={(e) => setCorrForm((f) => ({ ...f, reason: e.target.value }))}
              className="mt-1 w-full rounded-lg border border-border bg-background p-2.5 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowCorrectionModal(false)} className="h-8 rounded-lg border border-border px-3 text-xs">Cancel</button>
            <button type="submit" disabled={busy} className="h-8 rounded-lg bg-foreground px-3 text-xs font-medium text-background">Submit to HR</button>
          </div>
        </form>
      </NativeModalDialog>

      {/* Leave Request Modal */}
      <NativeModalDialog open={showLeaveModal} onClose={() => setShowLeaveModal(false)} title="Request leave">
        <form onSubmit={handleSubmitLeave} className="space-y-3">
          <div>
            <label htmlFor="ess-lt" className="block text-xs font-medium text-muted-foreground">Leave type</label>
            <select
              id="ess-lt"
              value={leaveForm.leaveTypeId}
              onChange={(e) => setLeaveForm((f) => ({ ...f, leaveTypeId: e.target.value }))}
              className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm"
            >
              {leaveTypes.map((lt) => (
                <option key={lt.id} value={lt.id}>{lt.name}</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="ess-ls" className="block text-xs font-medium text-muted-foreground">Start date</label>
              <input id="ess-ls" type="date" required value={leaveForm.startDate} onChange={(e) => setLeaveForm((f) => ({ ...f, startDate: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm" />
            </div>
            <div>
              <label htmlFor="ess-le" className="block text-xs font-medium text-muted-foreground">End date</label>
              <input id="ess-le" type="date" required value={leaveForm.endDate} onChange={(e) => setLeaveForm((f) => ({ ...f, endDate: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm" />
            </div>
          </div>
          <div>
            <label htmlFor="ess-lr" className="block text-xs font-medium text-muted-foreground">Reason</label>
            <textarea id="ess-lr" rows={2} required value={leaveForm.reason} onChange={(e) => setLeaveForm((f) => ({ ...f, reason: e.target.value }))} className="mt-1 w-full rounded-lg border border-border bg-background p-2.5 text-sm" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowLeaveModal(false)} className="h-8 rounded-lg border border-border px-3 text-xs">Cancel</button>
            <button type="submit" disabled={busy} className="h-8 rounded-lg bg-foreground px-3 text-xs font-medium text-background">Submit leave</button>
          </div>
        </form>
      </NativeModalDialog>

      {/* WFH / OT / Regularization Modal */}
      <NativeModalDialog open={showWorkforceModal} onClose={() => setShowWorkforceModal(false)} title="Work from home, overtime or attendance correction">
        <form onSubmit={handleSubmitWorkforce} className="space-y-3">
          <div>
            <label htmlFor="wf-type" className="block text-xs font-medium text-muted-foreground">Request type</label>
            <select id="wf-type" value={wfForm.requestType} onChange={(e) => setWfForm((f) => ({ ...f, requestType: e.target.value as any }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm">
              <option value="WORK_FROM_HOME">Work from home</option>
              <option value="ON_DUTY">On-duty / client site assignment</option>
              <option value="OVERTIME">Overtime</option>
              <option value="ATTENDANCE_REGULARIZATION">Attendance correction</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="wf-date" className="block text-xs font-medium text-muted-foreground">Date</label>
              <input id="wf-date" type="date" required value={wfForm.targetDate} onChange={(e) => setWfForm((f) => ({ ...f, targetDate: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm" />
            </div>
            {wfForm.requestType === 'OVERTIME' && (
              <div>
                <label htmlFor="wf-mins" className="block text-xs font-medium text-muted-foreground">Overtime minutes</label>
                <input id="wf-mins" type="number" min={15} value={wfForm.requestedMinutes} onChange={(e) => setWfForm((f) => ({ ...f, requestedMinutes: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm" />
              </div>
            )}
          </div>
          <div>
            <label htmlFor="wf-title" className="block text-xs font-medium text-muted-foreground">Title</label>
            <input id="wf-title" required value={wfForm.title} onChange={(e) => setWfForm((f) => ({ ...f, title: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm" />
          </div>
          <div>
            <label htmlFor="wf-reason" className="block text-xs font-medium text-muted-foreground">Reason</label>
            <textarea id="wf-reason" rows={2} required value={wfForm.reason} onChange={(e) => setWfForm((f) => ({ ...f, reason: e.target.value }))} className="mt-1 w-full rounded-lg border border-border bg-background p-2.5 text-sm" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowWorkforceModal(false)} className="h-8 rounded-lg border border-border px-3 text-xs">Cancel</button>
            <button type="submit" disabled={busy} className="h-8 rounded-lg bg-foreground px-3 text-xs font-medium text-background">Submit request</button>
          </div>
        </form>
      </NativeModalDialog>

      {/* Tax Declaration Modal */}
      <NativeModalDialog open={showTaxModal} onClose={() => setShowTaxModal(false)} title="Submit fiscal-year tax declaration">
        <form onSubmit={handleSubmitTax} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="tax-fy" className="block text-xs font-medium text-muted-foreground">Fiscal year</label>
              <input id="tax-fy" required value={taxForm.fiscalYear} onChange={(e) => setTaxForm((f) => ({ ...f, fiscalYear: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm" />
            </div>
            <div>
              <label htmlFor="tax-reg" className="block text-xs font-medium text-muted-foreground">Tax regime</label>
              <select id="tax-reg" value={taxForm.taxRegime} onChange={(e) => setTaxForm((f) => ({ ...f, taxRegime: e.target.value as any }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm">
                <option value="NEW_REGIME">New regime</option>
                <option value="OLD_REGIME">Old regime</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="tax-80c" className="block text-xs font-medium text-muted-foreground">Section 80C</label>
              <input id="tax-80c" type="number" min={0} value={taxForm.section80C} onChange={(e) => setTaxForm((f) => ({ ...f, section80C: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm tabular-nums" />
            </div>
            <div>
              <label htmlFor="tax-80d" className="block text-xs font-medium text-muted-foreground">Section 80D</label>
              <input id="tax-80d" type="number" min={0} value={taxForm.section80D} onChange={(e) => setTaxForm((f) => ({ ...f, section80D: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm tabular-nums" />
            </div>
            <div>
              <label htmlFor="tax-hra" className="block text-xs font-medium text-muted-foreground">Annual HRA rent</label>
              <input id="tax-hra" type="number" min={0} value={taxForm.hraRentAnnual} onChange={(e) => setTaxForm((f) => ({ ...f, hraRentAnnual: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm tabular-nums" />
            </div>
            <div>
              <label htmlFor="tax-nps" className="block text-xs font-medium text-muted-foreground">NPS 80CCD(1B)</label>
              <input id="tax-nps" type="number" min={0} value={taxForm.nps80CCD} onChange={(e) => setTaxForm((f) => ({ ...f, nps80CCD: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm tabular-nums" />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowTaxModal(false)} className="h-8 rounded-lg border border-border px-3 text-xs">Cancel</button>
            <button type="submit" disabled={busy} className="h-8 rounded-lg bg-foreground px-3 text-xs font-medium text-background">Submit declaration</button>
          </div>
        </form>
      </NativeModalDialog>

      {/* Expense Modal */}
      <NativeModalDialog open={showExpenseModal} onClose={() => setShowExpenseModal(false)} title="Submit expense reimbursement">
        <form onSubmit={handleSubmitExpense} className="space-y-3">
          <div>
            <label htmlFor="exp-cat" className="block text-xs font-medium text-muted-foreground">Category</label>
            <select id="exp-cat" value={expenseForm.categoryId} onChange={(e) => setExpenseForm((f) => ({ ...f, categoryId: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm">
              {expenseCats.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="exp-title" className="block text-xs font-medium text-muted-foreground">Description</label>
            <input id="exp-title" required value={expenseForm.title} onChange={(e) => setExpenseForm((f) => ({ ...f, title: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="exp-amt" className="block text-xs font-medium text-muted-foreground">Amount</label>
              <input id="exp-amt" type="number" step="0.01" required value={expenseForm.amount} onChange={(e) => setExpenseForm((f) => ({ ...f, amount: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm tabular-nums" />
            </div>
            <div>
              <label htmlFor="exp-date" className="block text-xs font-medium text-muted-foreground">Expense date</label>
              <input id="exp-date" type="date" required value={expenseForm.expenseDate} onChange={(e) => setExpenseForm((f) => ({ ...f, expenseDate: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm" />
            </div>
          </div>
          {wsId && hasPermission('ai.use') && (hasPermission('hrms.expenses.apply') || hasPermission('hrms.payroll.prepare')) ? (
            <ExpenseReceiptAiPanel
              workspaceId={wsId}
              inputId="ess-exp-receipt"
              receiptFile={expenseReceiptFile}
              onSelectReceiptFile={(f) => {
                setExpenseReceiptFile(f);
                if (!f) {
                  setExpenseAiExtracted(false);
                  setExpenseAiVerified(false);
                }
              }}
              hasExtractedDraft={expenseAiExtracted}
              verifiedChecked={expenseAiVerified}
              onVerifiedChange={setExpenseAiVerified}
              onDraftExtracted={() => setExpenseAiExtracted(true)}
              onApplyDraft={(draft) => {
                setExpenseForm((f) => ({
                  ...f,
                  ...(draft.title ? { title: draft.title } : {}),
                  ...(draft.expenseDate ? { expenseDate: draft.expenseDate } : {}),
                  ...(draft.amount ? { amount: draft.amount } : {}),
                  ...(draft.categoryId ? { categoryId: draft.categoryId } : {}),
                  ...(draft.description ? { notes: draft.description } : {}),
                }));
              }}
            />
          ) : (
            <div>
              <label htmlFor="ess-exp-receipt" className="block text-xs font-medium text-muted-foreground">Receipt (PDF/image)</label>
              <input id="ess-exp-receipt" type="file" accept="image/*,application/pdf" onChange={(e) => setExpenseReceiptFile(e.target.files?.[0] || null)} className="mt-1 block w-full text-xs text-muted-foreground" />
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowExpenseModal(false)} className="h-8 rounded-lg border border-border px-3 text-xs">Cancel</button>
            <button type="submit" disabled={busy || (expenseAiExtracted && !expenseAiVerified)} className="h-8 rounded-lg bg-foreground px-3 text-xs font-medium text-background disabled:opacity-50">Submit claim</button>
          </div>
        </form>
      </NativeModalDialog>

      {/* Support Ticket Modal */}
      <NativeModalDialog open={showTicketModal} onClose={() => setShowTicketModal(false)} title="Open HR support request">
        <form onSubmit={handleSubmitTicket} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="tk-cat" className="block text-xs font-medium text-muted-foreground">Category</label>
              <select id="tk-cat" value={ticketForm.category} onChange={(e) => setTicketForm((f) => ({ ...f, category: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm">
                <option value="GENERAL">General HR</option>
                <option value="PAYROLL">Payroll & tax</option>
                <option value="LEAVE">Leave & attendance</option>
                <option value="DOCUMENTS">Letters & documents</option>
                <option value="IT_ASSET">IT & assets</option>
              </select>
            </div>
            <div>
              <label htmlFor="tk-pri" className="block text-xs font-medium text-muted-foreground">Priority</label>
              <select id="tk-pri" value={ticketForm.priority} onChange={(e) => setTicketForm((f) => ({ ...f, priority: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm">
                <option value="LOW">Low</option>
                <option value="MEDIUM">Medium</option>
                <option value="HIGH">High</option>
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="tk-sub" className="block text-xs font-medium text-muted-foreground">Subject</label>
            <input id="tk-sub" required value={ticketForm.subject} onChange={(e) => setTicketForm((f) => ({ ...f, subject: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm" />
          </div>
          <div>
            <label htmlFor="tk-desc" className="block text-xs font-medium text-muted-foreground">Details</label>
            <textarea id="tk-desc" rows={3} required value={ticketForm.description} onChange={(e) => setTicketForm((f) => ({ ...f, description: e.target.value }))} className="mt-1 w-full rounded-lg border border-border bg-background p-2.5 text-sm" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowTicketModal(false)} className="h-8 rounded-lg border border-border px-3 text-xs">Cancel</button>
            <button type="submit" disabled={busy} className="h-8 rounded-lg bg-foreground px-3 text-xs font-medium text-background">Create ticket</button>
          </div>
        </form>
      </NativeModalDialog>

      {wsId && (
        <PolicyReaderDialog
          workspaceId={wsId}
          policyId={readingPolicyId}
          onClose={() => setReadingPolicyId(null)}
          onAcknowledged={(policy) => {
            setReadingPolicyId(null);
            setNotice(`You acknowledged ${policy.title}, version ${policy.version}.`);
            void loadPortal();
          }}
        />
      )}

      {/* Custom Form Modal */}
      <NativeModalDialog open={Boolean(activeFormModal)} onClose={() => setActiveFormModal(null)} title={activeFormModal?.title || 'Complete HR form'}>
        {activeFormModal && (
          <form onSubmit={handleSubmitCustomForm} className="space-y-3">
            {activeFormModal.description && <p className="text-xs text-muted-foreground">{activeFormModal.description}</p>}
            {(Array.isArray(activeFormModal.fieldsJson) ? activeFormModal.fieldsJson : []).map((fld: any) => (
              <div key={fld.key}>
                <label htmlFor={`cf-${fld.key}`} className="block text-xs font-medium text-muted-foreground">
                  {fld.label} {fld.required ? '*' : ''}
                </label>
                <input
                  id={`cf-${fld.key}`}
                  required={Boolean(fld.required)}
                  value={formAnswers[fld.key] || ''}
                  onChange={(e) => setFormAnswers((a) => ({ ...a, [fld.key]: e.target.value }))}
                  className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm"
                />
              </div>
            ))}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setActiveFormModal(null)} className="h-8 rounded-lg border border-border px-3 text-xs">Cancel</button>
              <button type="submit" disabled={busy} className="h-8 rounded-lg bg-foreground px-3 text-xs font-medium text-background">Submit response</button>
            </div>
          </form>
        )}
      </NativeModalDialog>
    </HrmsShell>
  );
}
