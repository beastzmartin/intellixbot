'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  Archive,
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  Link2,
  Lock,
  RotateCcw,
  Save,
  ShieldAlert,
  Unlink,
  Upload,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import {
  hrmsApi,
  type HrmsDocumentItem,
  type HrmsEmployee,
  type HrmsOrgStructure,
  type HrmsSubscriptionState,
} from '@/lib/api/hrms.api';
import {
  DOC_CATEGORY_LABELS,
  EMPLOYMENT_TYPE_LABELS,
  EmployeeCodeTag,
  EmployeeStatusBadge,
  HrmsAccessBanner,
} from '@/components/hrms/HrmsShell';
import { cn } from '@/lib/utils';

type TabKey = 'overview' | 'personal' | 'attendance' | 'documents' | 'history' | 'confidential' | 'audit';

export default function HrmsEmployeeProfilePage() {
  const params = useParams<{ employeeId: string }>();
  const employeeId = params?.employeeId;
  const { activeWorkspaceId, hasPermission } = useWorkspace();

  const [subState, setSubState] = useState<HrmsSubscriptionState | null>(null);
  const [employee, setEmployee] = useState<HrmsEmployee | null>(null);
  const [structure, setStructure] = useState<HrmsOrgStructure | null>(null);
  const [allEmployees, setAllEmployees] = useState<HrmsEmployee[]>([]);
  const [documents, setDocuments] = useState<HrmsDocumentItem[]>([]);
  const [attendanceSummary, setAttendanceSummary] = useState<any | null>(null);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [unlinked, setUnlinked] = useState<any[]>([]);
  const [activeTab, setActiveTab] = useState<TabKey>('overview');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Confidential reveal state
  const [revealed, setRevealed] = useState(false);

  // Editable sections
  const [empForm, setEmpForm] = useState<Record<string, any>>({});
  const [bankForm, setBankForm] = useState<Record<string, string>>({});
  const [confForm, setConfForm] = useState<Record<string, string>>({});

  // Link member / Transfer / Upload document modals
  const [selectedLinkUser, setSelectedLinkUser] = useState('');
  const [transferForm, setTransferForm] = useState({
    changeType: 'TRANSFER',
    departmentId: '',
    branchId: '',
    designation: '',
    jobGradeId: '',
    reason: '',
  });
  const [showTransfer, setShowTransfer] = useState(false);
  const [docUpload, setDocUpload] = useState({ title: '', category: 'CONTRACT', expiryDate: '', isConfidential: false, requiresAcknowledgment: true });
  const [docFile, setDocFile] = useState<File | null>(null);

  const canWrite = subState?.access === 'FULL';

  const load = useCallback(async (reveal = false) => {
    if (!activeWorkspaceId || !employeeId) return;
    setLoading(true);
    setError(null);
    try {
      const st = await hrmsApi.getStatus(activeWorkspaceId);
      setSubState(st);
      if (st.isPersonal || !st.available || st.access === 'BLOCKED') return;

      const [emp, org, dir, docs, attSum] = await Promise.all([
        hrmsApi.getEmployee(activeWorkspaceId, employeeId, reveal),
        hrmsApi.getStructure(activeWorkspaceId).catch(() => null),
        hrmsApi.listEmployees(activeWorkspaceId, { pageSize: 200 }).catch(() => ({ items: [] })),
        hrmsApi.listDocuments(activeWorkspaceId, { employeeId }).catch(() => []),
        hrmsApi.getEmployeeAttendanceSummary(activeWorkspaceId, employeeId, 30).catch(() => null),
      ]);
      setEmployee(emp);
      setAttendanceSummary(attSum);
      setRevealed(reveal);
      setStructure(org);
      setAllEmployees(dir.items || []);
      setDocuments(docs);
      setEmpForm({
        fullName: emp.fullName || '',
        workEmail: emp.workEmail || emp.email || '',
        personalEmail: emp.personalEmail || '',
        phoneNumber: emp.phoneNumber || '',
        alternatePhone: emp.alternatePhone || '',
        departmentId: emp.departmentId || '',
        teamId: emp.teamId || '',
        branchId: emp.branchId || '',
        legalEntityId: emp.legalEntityId || '',
        designation: emp.designation || '',
        jobGradeId: emp.jobGradeId || '',
        categoryId: emp.categoryId || '',
        primaryManagerEmployeeId: emp.primaryManagerEmployeeId || '',
        secondaryManagerEmployeeId: emp.secondaryManagerEmployeeId || '',
        employmentType: emp.employmentType || 'FULL_TIME',
        status: emp.status || 'ACTIVE',
        workMode: emp.workMode || '',
        workLocation: emp.workLocation || '',
        joiningDate: emp.joiningDate ? emp.joiningDate.slice(0, 10) : '',
        probationEndDate: emp.probationEndDate ? emp.probationEndDate.slice(0, 10) : '',
        tags: (emp.tags || []).join(', '),
        personalInfo: emp.personalInfo || {},
        emergencyContacts: emp.emergencyContacts || [],
        qualifications: emp.qualifications || [],
        customFieldValues: emp.customFieldValues || {},
      });
      if (reveal) {
        setBankForm({
          accountHolderName: emp.bankDetails?.accountHolderName || '',
          bankName: emp.bankDetails?.bankName || '',
          accountNumber: emp.bankDetails?.accountNumber || '',
          routingOrIfsc: emp.bankDetails?.routingOrIfsc || '',
          branchName: emp.bankDetails?.branchName || '',
          taxId: emp.bankDetails?.taxId || '',
        });
        setConfForm({
          nationalId: emp.confidentialInfo?.nationalId || '',
          passportNumber: emp.confidentialInfo?.passportNumber || '',
          compensationCurrency: emp.confidentialInfo?.compensationCurrency || 'INR',
          payFrequency: emp.confidentialInfo?.payFrequency || 'MONTHLY',
          ctcAmount: emp.confidentialInfo?.ctcAmount || '',
          backgroundCheckStatus: emp.confidentialInfo?.backgroundCheckStatus || '',
          hrNotes: emp.confidentialInfo?.hrNotes || '',
        });
      }

      if (!emp.hasLoginAccount && hasPermission('hrms.employees.create')) {
        hrmsApi.listUnlinkedMembers(activeWorkspaceId).then(setUnlinked).catch(() => setUnlinked([]));
      }
      if (hasPermission('hrms.audit.view')) {
        hrmsApi.getAuditLogs(activeWorkspaceId, { employeeId, limit: 40 }).then((r) => setAuditLogs(r.items || [])).catch(() => setAuditLogs([]));
      }
    } catch (e: any) {
      setError(e?.message || 'Unable to load employee profile');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, employeeId, hasPermission]);

  useEffect(() => {
    void load(false);
  }, [load]);

  const handleSaveEmployment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !employeeId) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await hrmsApi.updateEmployee(activeWorkspaceId, employeeId, {
        fullName: empForm.fullName,
        workEmail: empForm.workEmail || null,
        personalEmail: empForm.personalEmail || null,
        phoneNumber: empForm.phoneNumber || null,
        alternatePhone: empForm.alternatePhone || null,
        departmentId: empForm.departmentId || null,
        teamId: empForm.teamId || null,
        branchId: empForm.branchId || null,
        legalEntityId: empForm.legalEntityId || null,
        designation: empForm.designation || null,
        jobGradeId: empForm.jobGradeId || null,
        categoryId: empForm.categoryId || null,
        primaryManagerEmployeeId: empForm.primaryManagerEmployeeId || null,
        secondaryManagerEmployeeId: empForm.secondaryManagerEmployeeId || null,
        employmentType: empForm.employmentType,
        status: empForm.status,
        workMode: empForm.workMode || null,
        workLocation: empForm.workLocation || null,
        joiningDate: empForm.joiningDate || null,
        probationEndDate: empForm.probationEndDate || null,
        tags: empForm.tags
          ? String(empForm.tags)
              .split(',')
              .map((t: string) => t.trim())
              .filter(Boolean)
          : [],
        personalInfo: empForm.personalInfo,
        emergencyContacts: empForm.emergencyContacts,
        qualifications: empForm.qualifications,
        customFieldValues: empForm.customFieldValues,
      });
      setNotice('Employee profile updated.');
      await load(revealed);
    } catch (err: any) {
      setError(err?.message || 'Failed to save changes');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveConfidential = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !employeeId) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await hrmsApi.updateEmployee(activeWorkspaceId, employeeId, {
        bankDetails: bankForm,
        confidentialInfo: confForm,
      });
      setNotice('Encrypted bank & confidential HR details saved and audited.');
      await load(true);
    } catch (err: any) {
      setError(err?.message || 'Failed to save confidential details');
    } finally {
      setSaving(false);
    }
  };

  const handleTransferSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !employeeId) return;
    setSaving(true);
    setError(null);
    try {
      await hrmsApi.transferOrPromote(activeWorkspaceId, employeeId, {
        changeType: transferForm.changeType,
        ...(transferForm.departmentId ? { departmentId: transferForm.departmentId } : {}),
        ...(transferForm.branchId ? { branchId: transferForm.branchId } : {}),
        ...(transferForm.designation ? { designation: transferForm.designation } : {}),
        ...(transferForm.jobGradeId ? { jobGradeId: transferForm.jobGradeId } : {}),
        reason: transferForm.reason || undefined,
      });
      setShowTransfer(false);
      setNotice('Employment movement recorded in history.');
      await load(revealed);
    } catch (err: any) {
      setError(err?.message || 'Failed to record movement');
    } finally {
      setSaving(false);
    }
  };

  const handleUploadDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !employeeId || !docUpload.title.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append('title', docUpload.title.trim());
      fd.append('category', docUpload.category);
      if (docUpload.expiryDate) fd.append('expiryDate', docUpload.expiryDate);
      fd.append('isConfidential', String(docUpload.isConfidential));
      fd.append('requiresAcknowledgment', String(docUpload.requiresAcknowledgment));
      if (docFile) fd.append('file', docFile);
      await hrmsApi.uploadDocument(activeWorkspaceId, employeeId, fd);
      setDocUpload({ title: '', category: 'CONTRACT', expiryDate: '', isConfidential: false, requiresAcknowledgment: true });
      setDocFile(null);
      setNotice('Document uploaded.');
      await load(revealed);
    } catch (err: any) {
      setError(err?.message || 'Upload failed');
    } finally {
      setSaving(false);
    }
  };

  const tabs: Array<{ key: TabKey; label: string; visible: boolean }> = [
    { key: 'overview', label: 'Overview & employment', visible: true },
    { key: 'personal', label: 'Personal & qualifications', visible: Boolean(employee?.fieldAccess?.personal?.view ?? true) },
    { key: 'attendance', label: 'Attendance & shifts', visible: Boolean(attendanceSummary) },
    { key: 'documents', label: `Documents (${documents.length})`, visible: hasPermission('hrms.documents.view') },
    { key: 'history', label: 'Employment history', visible: true },
    {
      key: 'confidential',
      label: 'Confidential & bank',
      visible: Boolean(employee?.fieldAccess?.bank?.view || employee?.fieldAccess?.confidential?.view),
    },
    { key: 'audit', label: 'Audit trail', visible: hasPermission('hrms.audit.view') },
  ];

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 px-6 py-6">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Link href="/hrms/directory" className="inline-flex items-center gap-1 hover:text-foreground">
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.5} />
          <span>People directory</span>
        </Link>
        <span>/</span>
        <span className="text-foreground">{employee?.fullName || 'Employee profile'}</span>
      </div>

      <HrmsAccessBanner state={subState} />

      {loading && (
        <div className="space-y-3 rounded-xl border border-border bg-surface p-6">
          <div className="h-6 w-48 rounded bg-muted" />
          <div className="h-4 w-72 rounded bg-muted" />
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-destructive/30 bg-surface px-4 py-3 text-sm text-destructive">{error}</div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-4 py-2.5 text-sm text-emerald-700 dark:text-emerald-400">
          {notice}
        </div>
      )}

      {!loading && employee && (
        <>
          {/* Profile header */}
          <div className="rounded-xl border border-border bg-surface p-6">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2.5">
                  <EmployeeCodeTag code={employee.employeeCode} />
                  <EmployeeStatusBadge status={employee.status} />
                  <span className="text-xs text-muted-foreground">
                    {EMPLOYMENT_TYPE_LABELS[employee.employmentType] || employee.employmentType}
                  </span>
                  {employee.archivedAt && (
                    <span className="rounded border border-border bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                      Archived
                    </span>
                  )}
                </div>
                <h1 className="text-xl font-semibold tracking-tight text-foreground">{employee.fullName}</h1>
                <p className="text-sm text-muted-foreground">
                  {employee.designation || employee.designationRef?.name || 'No designation'}
                  {employee.department ? ` · ${employee.department.name}` : ''}
                  {employee.branch ? ` · ${employee.branch.name}` : ''}
                  {employee.jobGrade ? ` · Grade ${employee.jobGrade.code}` : ''}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {canWrite && hasPermission('hrms.org.manage') && !employee.archivedAt && (
                  <button
                    type="button"
                    onClick={() => setShowTransfer((v) => !v)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-hover"
                  >
                    <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>Transfer / promote</span>
                  </button>
                )}
                {canWrite && hasPermission('hrms.employees.archive') && (
                  employee.archivedAt ? (
                    <button
                      type="button"
                      onClick={() => activeWorkspaceId && void hrmsApi.restoreEmployee(activeWorkspaceId, employee.id).then(() => load(revealed))}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-hover"
                    >
                      <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} />
                      <span>Restore</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        activeWorkspaceId &&
                        void hrmsApi.archiveEmployee(activeWorkspaceId, employee.id, { status: 'RESIGNED' }).then(() => load(revealed))
                      }
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-destructive/40 bg-surface px-3 text-xs font-medium text-destructive hover:bg-destructive/5"
                    >
                      <Archive className="h-3.5 w-3.5" strokeWidth={1.5} />
                      <span>Archive</span>
                    </button>
                  )
                )}
              </div>
            </div>

            {/* Login Account Linking strip */}
            <div className="mt-4 flex flex-col gap-2 border-t border-border pt-4 text-xs sm:flex-row sm:items-center sm:justify-between">
              {employee.hasLoginAccount ? (
                <>
                  <span className="inline-flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
                    <Link2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>Linked to workspace login account ({employee.workEmail || employee.email || employee.phoneNumber || 'Active member'})</span>
                  </span>
                  {canWrite && hasPermission('hrms.employees.edit') && (
                    <button
                      type="button"
                      onClick={() => activeWorkspaceId && void hrmsApi.unlinkMember(activeWorkspaceId, employee.id).then(() => load(revealed))}
                      className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
                    >
                      <Unlink className="h-3.5 w-3.5" strokeWidth={1.5} />
                      <span>Unlink login account</span>
                    </button>
                  )}
                </>
              ) : (
                <>
                  <span className="text-muted-foreground">
                    HR record without workspace login account. Link an existing member safely without duplication:
                  </span>
                  {canWrite && hasPermission('hrms.employees.edit') && (
                    <div className="flex items-center gap-2">
                      <select
                        value={selectedLinkUser}
                        onChange={(e) => setSelectedLinkUser(e.target.value)}
                        className="h-8 rounded-md border border-input-border bg-input px-2 text-xs"
                      >
                        <option value="">Select unlinked workspace member...</option>
                        {unlinked.map((m) => (
                          <option key={m.userId} value={m.userId}>{m.displayName}</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!selectedLinkUser}
                        onClick={() =>
                          activeWorkspaceId &&
                          selectedLinkUser &&
                          void hrmsApi.linkMember(activeWorkspaceId, employee.id, selectedLinkUser).then(() => {
                            setSelectedLinkUser('');
                            return load(revealed);
                          })
                        }
                        className="h-8 rounded-md bg-primary px-3 font-medium text-primary-foreground disabled:opacity-40"
                      >
                        Link member
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Transfer / Promote inline panel */}
          {showTransfer && (
            <form onSubmit={handleTransferSubmit} className="rounded-xl border border-border bg-surface p-5 space-y-4">
              <h2 className="text-sm font-medium text-foreground">Record transfer, promotion, or probation confirmation</h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <select
                  value={transferForm.changeType}
                  onChange={(e) => setTransferForm({ ...transferForm, changeType: e.target.value })}
                  className="h-9 rounded-lg border border-input-border bg-input px-3 text-sm"
                >
                  <option value="TRANSFER">Department / branch transfer</option>
                  <option value="PROMOTION">Promotion</option>
                  <option value="PROBATION_CONFIRMED">Confirm probation</option>
                  <option value="STATUS_CHANGE">Status change</option>
                </select>
                <select
                  value={transferForm.departmentId}
                  onChange={(e) => setTransferForm({ ...transferForm, departmentId: e.target.value })}
                  className="h-9 rounded-lg border border-input-border bg-input px-3 text-sm"
                >
                  <option value="">Keep current department</option>
                  {(structure?.departments || []).map((d: any) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
                </select>
                <select
                  value={transferForm.branchId}
                  onChange={(e) => setTransferForm({ ...transferForm, branchId: e.target.value })}
                  className="h-9 rounded-lg border border-input-border bg-input px-3 text-sm"
                >
                  <option value="">Keep current branch</option>
                  {(structure?.branches || []).map((b: any) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
                <input
                  value={transferForm.designation}
                  onChange={(e) => setTransferForm({ ...transferForm, designation: e.target.value })}
                  placeholder="New designation (optional)"
                  className="h-9 rounded-lg border border-input-border bg-input px-3 text-sm"
                />
                <select
                  value={transferForm.jobGradeId}
                  onChange={(e) => setTransferForm({ ...transferForm, jobGradeId: e.target.value })}
                  className="h-9 rounded-lg border border-input-border bg-input px-3 text-sm"
                >
                  <option value="">Keep current job grade</option>
                  {(structure?.jobGrades || []).map((g: any) => (
                    <option key={g.id} value={g.id}>{g.code} — {g.name}</option>
                  ))}
                </select>
                <input
                  value={transferForm.reason}
                  onChange={(e) => setTransferForm({ ...transferForm, reason: e.target.value })}
                  placeholder="Reason / effective notes"
                  className="h-9 rounded-lg border border-input-border bg-input px-3 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setShowTransfer(false)} className="h-8 rounded-lg border border-border px-3 text-xs">
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="h-8 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground">
                  Save movement
                </button>
              </div>
            </form>
          )}

          {/* Accessible single-row horizontal tablist with border-bottom underline (Modern Web Guidance) */}
          <div className="border-b border-border">
            <div role="tablist" aria-label="Employee profile sections" className="flex gap-1 overflow-x-auto">
              {tabs
                .filter((t) => t.visible)
                .map((t) => {
                  const selected = activeTab === t.key;
                  return (
                    <button
                      key={t.key}
                      type="button"
                      role="tab"
                      id={`tab-${t.key}`}
                      aria-selected={selected}
                      onClick={() => setActiveTab(t.key)}
                      className={cn(
                        'relative shrink-0 px-3.5 py-2.5 text-sm font-medium transition-colors',
                        selected ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {t.label}
                      {selected && (
                        <span
                          aria-hidden="true"
                          className="absolute inset-x-0 bottom-0 border-b-2 border-primary"
                        />
                      )}
                    </button>
                  );
                })}
            </div>
          </div>

          {/* Tab Panel: Overview & Employment */}
          {activeTab === 'overview' && (
            <form onSubmit={handleSaveEmployment} role="tabpanel" aria-labelledby="tab-overview" className="rounded-xl border border-border bg-surface p-6 space-y-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {[
                  { label: 'Full name', key: 'fullName', type: 'text' },
                  { label: 'Work email', key: 'workEmail', type: 'email' },
                  { label: 'Phone number', key: 'phoneNumber', type: 'text' },
                  { label: 'Designation', key: 'designation', type: 'text' },
                  { label: 'Work location', key: 'workLocation', type: 'text' },
                  { label: 'Joining date', key: 'joiningDate', type: 'date' },
                  { label: 'Probation end date', key: 'probationEndDate', type: 'date' },
                  { label: 'Tags (comma-separated)', key: 'tags', type: 'text' },
                ].map((f) => (
                  <div key={f.key}>
                    <label className="block text-xs font-medium text-muted-foreground">{f.label}</label>
                    <input
                      type={f.type}
                      disabled={!canWrite || !hasPermission('hrms.employees.edit')}
                      value={empForm[f.key] || ''}
                      onChange={(e) => setEmpForm({ ...empForm, [f.key]: e.target.value })}
                      className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 text-sm text-foreground disabled:opacity-60"
                    />
                  </div>
                ))}

                <div>
                  <label className="block text-xs font-medium text-muted-foreground">Status</label>
                  <select
                    disabled={!canWrite || !hasPermission('hrms.employees.edit')}
                    value={empForm.status || 'ACTIVE'}
                    onChange={(e) => setEmpForm({ ...empForm, status: e.target.value })}
                    className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 text-sm"
                  >
                    <option value="ACTIVE">Active</option>
                    <option value="PROBATION">Probation</option>
                    <option value="INTERNSHIP">Internship</option>
                    <option value="CONTRACTUAL">Contractual</option>
                    <option value="ON_LEAVE">On leave</option>
                    <option value="SUSPENDED">Suspended</option>
                    <option value="RESIGNED">Resigned</option>
                    <option value="TERMINATED">Terminated</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-muted-foreground">Department</label>
                  <select
                    disabled={!canWrite || !hasPermission('hrms.employees.edit')}
                    value={empForm.departmentId || ''}
                    onChange={(e) => setEmpForm({ ...empForm, departmentId: e.target.value })}
                    className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 text-sm"
                  >
                    <option value="">None</option>
                    {(structure?.departments || []).map((d: any) => (
                      <option key={d.id} value={d.id}>{d.name}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-muted-foreground">Branch</label>
                  <select
                    disabled={!canWrite || !hasPermission('hrms.employees.edit')}
                    value={empForm.branchId || ''}
                    onChange={(e) => setEmpForm({ ...empForm, branchId: e.target.value })}
                    className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 text-sm"
                  >
                    <option value="">None</option>
                    {(structure?.branches || []).map((b: any) => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-muted-foreground">Legal entity</label>
                  <select
                    disabled={!canWrite || !hasPermission('hrms.employees.edit')}
                    value={empForm.legalEntityId || ''}
                    onChange={(e) => setEmpForm({ ...empForm, legalEntityId: e.target.value })}
                    className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 text-sm"
                  >
                    <option value="">None</option>
                    {(structure?.legalEntities || []).map((l: any) => (
                      <option key={l.id} value={l.id}>{l.name}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-muted-foreground">Primary reporting manager</label>
                  <select
                    disabled={!canWrite || !hasPermission('hrms.employees.edit')}
                    value={empForm.primaryManagerEmployeeId || ''}
                    onChange={(e) => setEmpForm({ ...empForm, primaryManagerEmployeeId: e.target.value })}
                    className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 text-sm"
                  >
                    <option value="">None</option>
                    {allEmployees
                      .filter((m) => m.id !== employee.id)
                      .map((m) => (
                        <option key={m.id} value={m.id}>{m.fullName} ({m.employeeCode})</option>
                      ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-muted-foreground">Secondary reporting manager</label>
                  <select
                    disabled={!canWrite || !hasPermission('hrms.employees.edit')}
                    value={empForm.secondaryManagerEmployeeId || ''}
                    onChange={(e) => setEmpForm({ ...empForm, secondaryManagerEmployeeId: e.target.value })}
                    className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 text-sm"
                  >
                    <option value="">None</option>
                    {allEmployees
                      .filter((m) => m.id !== employee.id)
                      .map((m) => (
                        <option key={m.id} value={m.id}>{m.fullName} ({m.employeeCode})</option>
                      ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-muted-foreground">Employee category</label>
                  <select
                    disabled={!canWrite || !hasPermission('hrms.employees.edit')}
                    value={empForm.categoryId || ''}
                    onChange={(e) => setEmpForm({ ...empForm, categoryId: e.target.value })}
                    className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 text-sm"
                  >
                    <option value="">None</option>
                    {(structure?.categories || []).map((c: any) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Custom employee fields */}
              {(structure?.customFields || []).filter((f: any) => f.isActive).length > 0 && (
                <div className="border-t border-border pt-5">
                  <h3 className="text-xs font-medium text-muted-foreground">Custom employee fields</h3>
                  <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {(structure?.customFields || [])
                      .filter((f: any) => f.isActive)
                      .map((cf: any) => (
                        <div key={cf.id}>
                          <label className="block text-xs font-medium text-muted-foreground">{cf.label}</label>
                          <input
                            disabled={!canWrite || !hasPermission('hrms.employees.edit')}
                            value={empForm.customFieldValues?.[cf.key] ?? ''}
                            onChange={(e) =>
                              setEmpForm({
                                ...empForm,
                                customFieldValues: { ...(empForm.customFieldValues || {}), [cf.key]: e.target.value },
                              })
                            }
                            className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 text-sm"
                          />
                        </div>
                      ))}
                  </div>
                </div>
              )}

              {canWrite && hasPermission('hrms.employees.edit') && (
                <div className="flex justify-end border-t border-border pt-4">
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
                  >
                    <Save className="h-4 w-4" strokeWidth={1.5} />
                    <span>{saving ? 'Saving...' : 'Save profile'}</span>
                  </button>
                </div>
              )}
            </form>
          )}

          {/* Tab Panel: Personal, Emergency Contacts & Qualifications */}
          {activeTab === 'personal' && (
            <form onSubmit={handleSaveEmployment} role="tabpanel" aria-labelledby="tab-personal" className="rounded-xl border border-border bg-surface p-6 space-y-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {[
                  { label: 'Date of birth', key: 'dateOfBirth', type: 'date' },
                  { label: 'Gender', key: 'gender', type: 'text' },
                  { label: 'Blood group', key: 'bloodGroup', type: 'text' },
                  { label: 'Nationality', key: 'nationality', type: 'text' },
                  { label: 'Marital status', key: 'maritalStatus', type: 'text' },
                  { label: 'Current address', key: 'currentAddress', type: 'text' },
                ].map((f) => (
                  <div key={f.key}>
                    <label className="block text-xs font-medium text-muted-foreground">{f.label}</label>
                    <input
                      type={f.type}
                      disabled={!canWrite}
                      value={empForm.personalInfo?.[f.key] || ''}
                      onChange={(e) =>
                        setEmpForm({
                          ...empForm,
                          personalInfo: { ...(empForm.personalInfo || {}), [f.key]: e.target.value },
                        })
                      }
                      className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 text-sm"
                    />
                  </div>
                ))}
              </div>
              {canWrite && (
                <div className="flex justify-end border-t border-border pt-4">
                  <button type="submit" disabled={saving} className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground">
                    <Save className="h-4 w-4" strokeWidth={1.5} />
                    <span>Save personal details</span>
                  </button>
                </div>
              )}
            </form>
          )}

          {/* Tab Panel: Documents */}
          {activeTab === 'documents' && (
            <div role="tabpanel" aria-labelledby="tab-documents" className="space-y-4">
              {canWrite && hasPermission('hrms.documents.manage') && (
                <form onSubmit={handleUploadDoc} className="rounded-xl border border-border bg-surface p-5 space-y-3">
                  <h2 className="text-sm font-medium text-foreground">Upload employee document</h2>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                    <input
                      required
                      value={docUpload.title}
                      onChange={(e) => setDocUpload({ ...docUpload, title: e.target.value })}
                      placeholder="Document title"
                      className="h-9 rounded-lg border border-input-border bg-input px-3 text-sm"
                    />
                    <select
                      value={docUpload.category}
                      onChange={(e) => setDocUpload({ ...docUpload, category: e.target.value })}
                      className="h-9 rounded-lg border border-input-border bg-input px-3 text-sm"
                    >
                      {Object.entries(DOC_CATEGORY_LABELS).map(([k, l]) => (
                        <option key={k} value={k}>{l}</option>
                      ))}
                    </select>
                    <input
                      type="date"
                      value={docUpload.expiryDate}
                      onChange={(e) => setDocUpload({ ...docUpload, expiryDate: e.target.value })}
                      aria-label="Expiry date"
                      className="h-9 rounded-lg border border-input-border bg-input px-3 text-sm"
                    />
                    <input
                      type="file"
                      onChange={(e) => setDocFile(e.target.files?.[0] || null)}
                      className="h-9 rounded-lg border border-input-border bg-input px-2 py-1.5 text-xs"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-4 text-xs text-muted-foreground">
                      <label className="inline-flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={docUpload.isConfidential}
                          onChange={(e) => setDocUpload({ ...docUpload, isConfidential: e.target.checked })}
                        />
                        <span>Confidential (HR only)</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={docUpload.requiresAcknowledgment}
                          onChange={(e) => setDocUpload({ ...docUpload, requiresAcknowledgment: e.target.checked })}
                        />
                        <span>Require acknowledgment</span>
                      </label>
                    </div>
                    <button
                      type="submit"
                      disabled={saving}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-medium text-primary-foreground"
                    >
                      <Upload className="h-3.5 w-3.5" strokeWidth={1.5} />
                      <span>Upload</span>
                    </button>
                  </div>
                </form>
              )}

              <div className="rounded-xl border border-border bg-surface">
                {documents.length === 0 ? (
                  <p className="p-8 text-center text-sm text-muted-foreground">No documents uploaded for this employee.</p>
                ) : (
                  <ul className="divide-y divide-border">
                    {documents.map((doc) => (
                      <li key={doc.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2">
                            <FileText className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
                            <span className="truncate text-sm font-medium text-foreground">{doc.title}</span>
                            <span className="font-mono text-[11px] text-muted-foreground">v{doc.currentVersion}</span>
                            {doc.isConfidential && (
                              <span className="inline-flex items-center gap-1 rounded border border-amber-500/30 bg-amber-500/5 px-1.5 py-0.5 text-[11px] text-amber-700 dark:text-amber-400">
                                <Lock className="h-3 w-3" />
                                Confidential
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {DOC_CATEGORY_LABELS[doc.category] || doc.category}
                            {doc.expiryDate ? ` · Expires ${doc.expiryDate.slice(0, 10)}` : ''}
                            {doc.acknowledgedAt ? ` · Acknowledged ${doc.acknowledgedAt.slice(0, 10)}` : doc.requiresAcknowledgment ? ' · Acknowledgment pending' : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          {doc.requiresAcknowledgment && !doc.acknowledgedAt && canWrite && (
                            <button
                              type="button"
                              onClick={() => activeWorkspaceId && void hrmsApi.acknowledgeDocument(activeWorkspaceId, doc.id).then(() => load(revealed))}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-2.5 text-xs font-medium hover:bg-surface-hover"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                              <span>Acknowledge</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => activeWorkspaceId && void hrmsApi.downloadDocument(activeWorkspaceId, doc.id, doc.title)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-border px-2.5 text-xs font-medium hover:bg-surface-hover"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>Download</span>
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {/* Tab Panel: Employment History */}
          {activeTab === 'history' && (
            <div role="tabpanel" aria-labelledby="tab-history" className="rounded-xl border border-border bg-surface p-6">
              {(employee.employmentHistory || []).length === 0 ? (
                <p className="text-sm text-muted-foreground">No employment history entries recorded.</p>
              ) : (
                <ol className="space-y-4 border-l border-border pl-5">
                  {(employee.employmentHistory || []).map((ev) => (
                    <li key={ev.id} className="relative">
                      <span className="absolute -left-[25px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-surface bg-primary" />
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-foreground">
                          {ev.changeType.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}
                        </span>
                        <span className="font-mono text-xs text-muted-foreground tabular-nums">
                          {ev.effectiveDate.slice(0, 10)}
                        </span>
                      </div>
                      {ev.reason && <p className="mt-0.5 text-xs text-muted-foreground">{ev.reason}</p>}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}

          {/* Tab Panel: Attendance & Shifts */}
          {activeTab === 'attendance' && attendanceSummary && (
            <div role="tabpanel" aria-labelledby="tab-attendance" className="rounded-xl border border-border bg-surface p-6 space-y-5 text-xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-4">
                <div>
                  <h2 className="text-sm font-semibold text-foreground">
                    30-Day Attendance & Assigned Shift
                  </h2>
                  <p className="text-muted-foreground mt-0.5">
                    Active shift:{' '}
                    <span className="font-medium text-foreground">
                      {attendanceSummary.activeShift
                        ? `${attendanceSummary.activeShift.name} (${attendanceSummary.activeShift.startTime}–${attendanceSummary.activeShift.endTime})`
                        : 'Workspace standard hours'}
                    </span>
                    {!attendanceSummary.attendanceModuleSubscribed && ' · Standalone HRMS summary mode'}
                  </p>
                </div>
                {attendanceSummary.attendanceModuleSubscribed && (
                  <Link href="/attendance" className="rounded-lg border border-border px-3 py-1.5 font-medium text-foreground hover:bg-surface-hover self-start">
                    Open Attendance Module
                  </Link>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
                {[
                  { label: 'Present', val: attendanceSummary.summary?.present ?? 0 },
                  { label: 'Late', val: attendanceSummary.summary?.late ?? 0 },
                  { label: 'Half day', val: attendanceSummary.summary?.halfDay ?? 0 },
                  { label: 'On leave', val: attendanceSummary.summary?.onLeave ?? 0 },
                  { label: 'On-Duty', val: attendanceSummary.summary?.onDuty ?? 0 },
                  { label: 'Approved OT', val: `${Math.round(((attendanceSummary.summary?.approvedOvertimeMinutes ?? attendanceSummary.summary?.totalOvertimeMinutes ?? 0) / 60) * 10) / 10}h` },
                  { label: 'Worked / Exp', val: `${Math.round((attendanceSummary.summary?.totalWorkMinutes ?? 0) / 60)}/${Math.round((attendanceSummary.summary?.totalExpectedMinutes ?? 0) / 60)}h` },
                  { label: 'Discrepancies', val: attendanceSummary.summary?.openDiscrepancies ?? 0 },
                ].map((k) => (
                  <div key={k.label} className="rounded-lg border border-border p-3">
                    <p className="text-muted-foreground">{k.label}</p>
                    <p className="mt-1 text-lg font-semibold font-mono text-foreground tabular-nums">{k.val}</p>
                  </div>
                ))}
              </div>

              {attendanceSummary.currentPeriodProjection && (
                <div className="rounded-lg border border-border bg-muted/20 p-4 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-foreground">
                        Current Cycle Projection ({attendanceSummary.currentPeriodProjection.periodKey})
                      </span>
                      <span className="ml-2 rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                        {attendanceSummary.currentPeriodProjection.closingStatus}
                        {attendanceSummary.currentPeriodProjection.snapshotLocked ? ' · LOCKED' : ''}
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      Basis: {String(attendanceSummary.currentPeriodProjection.lopDayBasis || '').replace(/_/g, ' ')}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                    <div>
                      <p className="text-muted-foreground">Payable / LOP</p>
                      <p className="font-mono font-semibold text-foreground tabular-nums">
                        {attendanceSummary.currentPeriodProjection.payableDays}d / {attendanceSummary.currentPeriodProjection.lopDays}d
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Late deduction</p>
                      <p className="font-mono font-medium tabular-nums">
                        {attendanceSummary.currentPeriodProjection.lateDeductionDays ?? 0}d
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">OT (WD / WK / HL / NG)</p>
                      <p className="font-mono font-medium tabular-nums">
                        {Math.round(((attendanceSummary.currentPeriodProjection.overtimeBreakdown?.weekdayMinutes ?? 0) / 60) * 10) / 10} /{' '}
                        {Math.round(((attendanceSummary.currentPeriodProjection.overtimeBreakdown?.weekendMinutes ?? 0) / 60) * 10) / 10} /{' '}
                        {Math.round(((attendanceSummary.currentPeriodProjection.overtimeBreakdown?.holidayMinutes ?? 0) / 60) * 10) / 10} /{' '}
                        {Math.round(((attendanceSummary.currentPeriodProjection.overtimeBreakdown?.nightMinutes ?? 0) / 60) * 10) / 10}h
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Shift / night / field allow.</p>
                      <p className="font-mono font-medium tabular-nums">
                        {Number(attendanceSummary.currentPeriodProjection.allowances?.totalAmount ?? 0).toLocaleString()}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">Comp-Off FIFO active</p>
                      <p className="font-mono font-medium tabular-nums">
                        {attendanceSummary.compOffSummary?.activeDays ?? 0}d
                        {attendanceSummary.compOffSummary?.nextExpiryDate ? (
                          <span className="ml-1 text-[10px] text-muted-foreground">
                            (exp {attendanceSummary.compOffSummary.nextExpiryDate})
                          </span>
                        ) : null}
                      </p>
                    </div>
                  </div>
                  {attendanceSummary.taskUtilizationSummary && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5 text-[11px] text-muted-foreground">
                      <span>
                        Advisory Task Utilization ({attendanceSummary.taskUtilizationSummary.periodKey}):{' '}
                        {attendanceSummary.taskUtilizationSummary.taskTimeEnabled
                          ? `${Math.round((attendanceSummary.taskUtilizationSummary.loggedTaskMinutes / 60) * 10) / 10}h logged vs ${Math.round((attendanceSummary.taskUtilizationSummary.attendanceWorkMinutes / 60) * 10) / 10}h attended (${attendanceSummary.taskUtilizationSummary.utilizationPct}%)`
                          : 'Tasks & Time Tracking module not subscribed'}
                      </span>
                      <span className="font-mono uppercase">Payroll impact: NONE</span>
                    </div>
                  )}
                </div>
              )}

              {attendanceSummary.currentPeriod && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 px-4 py-2.5 text-xs">
                  <span className="text-muted-foreground">
                    Period <span className="font-mono font-medium text-foreground">{attendanceSummary.currentPeriod.periodKey}</span> status:{' '}
                    <span className="font-medium text-foreground">{attendanceSummary.currentPeriod.status}</span> (v{attendanceSummary.currentPeriod.version})
                  </span>
                  <span className="font-mono text-muted-foreground tabular-nums">
                    Paid/Unpaid Breaks: {attendanceSummary.summary?.totalPaidBreakMinutes ?? 0}m / {attendanceSummary.summary?.totalUnpaidBreakMinutes ?? 0}m · QR: {attendanceSummary.summary?.qrVerifiedCount ?? 0} · Offline: {attendanceSummary.summary?.offlineSyncedCount ?? 0}
                  </span>
                </div>
              )}

              {(attendanceSummary.recentRecords || []).length > 0 && (
                <div tabIndex={0} role="region" aria-label="Recent attendance records" className="overflow-x-auto rounded-lg border border-border">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="bg-muted/40 text-muted-foreground border-b border-border">
                      <tr>
                        <th scope="col" className="px-3 py-2.5 font-medium">Date</th>
                        <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
                        <th scope="col" className="px-3 py-2.5 font-medium">In / Out</th>
                        <th scope="col" className="px-3 py-2.5 text-right font-medium">Work</th>
                        <th scope="col" className="px-3 py-2.5 text-right font-medium">Payable</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {attendanceSummary.recentRecords.map((rec: any) => (
                        <tr key={rec.id}>
                          <td className="px-3 py-2 font-mono text-foreground">{String(rec.date).slice(0, 10)}</td>
                          <td className="px-3 py-2">{rec.status}</td>
                          <td className="px-3 py-2 font-mono text-muted-foreground">
                            {rec.checkInAt ? new Date(rec.checkInAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}
                            {' → '}
                            {rec.checkOutAt ? new Date(rec.checkOutAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {rec.workMinutes > 0 ? `${Math.floor(rec.workMinutes / 60)}h ${rec.workMinutes % 60}m` : '—'}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-foreground">
                            {rec.payableUnits !== undefined ? `${Number(rec.payableUnits).toFixed(2)}d` : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Tab Panel: Confidential & Bank Details */}
          {activeTab === 'confidential' && (
            <div role="tabpanel" aria-labelledby="tab-confidential" className="rounded-xl border border-border bg-surface p-6 space-y-5">
              <div className="flex flex-col gap-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-2.5">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" strokeWidth={1.5} />
                  <div className="text-xs">
                    <p className="font-medium text-foreground">AES-256-GCM encrypted & access-audited</p>
                    <p className="text-muted-foreground">
                      Revealing unmasked bank or confidential HR fields records an immutable entry in the HR audit trail.
                    </p>
                  </div>
                </div>
                {!revealed && (
                  <button
                    type="button"
                    onClick={() => void load(true)}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-hover"
                  >
                    <Eye className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>Reveal & edit</span>
                  </button>
                )}
              </div>

              {!revealed ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 text-xs">
                  <div className="rounded-lg border border-border p-4 space-y-1.5">
                    <p className="font-medium text-foreground">Bank details (masked)</p>
                    <p className="text-muted-foreground">Bank: {employee.bankDetails?.bankName || 'Not set'}</p>
                    <p className="font-mono text-muted-foreground">Account: {employee.bankDetails?.accountNumber || '—'}</p>
                    <p className="font-mono text-muted-foreground">IFSC / Routing: {employee.bankDetails?.routingOrIfsc || '—'}</p>
                  </div>
                  <div className="rounded-lg border border-border p-4 space-y-1.5">
                    <p className="font-medium text-foreground">Confidential HR info (masked)</p>
                    <p className="font-mono text-muted-foreground">National ID: {employee.confidentialInfo?.nationalId || '—'}</p>
                    <p className="font-mono text-muted-foreground">CTC: {employee.confidentialInfo?.ctcAmount || '—'}</p>
                    <p className="text-muted-foreground">Background check: {employee.confidentialInfo?.backgroundCheckStatus || '—'}</p>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSaveConfidential} className="space-y-5">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {[
                      { label: 'Account holder name', key: 'accountHolderName', target: 'bank' },
                      { label: 'Bank name', key: 'bankName', target: 'bank' },
                      { label: 'Account number', key: 'accountNumber', target: 'bank' },
                      { label: 'IFSC / Routing code', key: 'routingOrIfsc', target: 'bank' },
                      { label: 'Branch name', key: 'branchName', target: 'bank' },
                      { label: 'Tax ID / PAN', key: 'taxId', target: 'bank' },
                      { label: 'National ID', key: 'nationalId', target: 'conf' },
                      { label: 'Passport number', key: 'passportNumber', target: 'conf' },
                      { label: 'CTC amount', key: 'ctcAmount', target: 'conf' },
                      { label: 'Background check status', key: 'backgroundCheckStatus', target: 'conf' },
                    ].map((f) => (
                      <div key={f.key}>
                        <label className="block text-xs font-medium text-muted-foreground">{f.label}</label>
                        <input
                          value={f.target === 'bank' ? bankForm[f.key] || '' : confForm[f.key] || ''}
                          onChange={(e) =>
                            f.target === 'bank'
                              ? setBankForm({ ...bankForm, [f.key]: e.target.value })
                              : setConfForm({ ...confForm, [f.key]: e.target.value })
                          }
                          className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 font-mono text-sm"
                        />
                      </div>
                    ))}
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-muted-foreground">Confidential HR notes</label>
                    <textarea
                      rows={3}
                      value={confForm.hrNotes || ''}
                      onChange={(e) => setConfForm({ ...confForm, hrNotes: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-input-border bg-input p-3 text-sm"
                    />
                  </div>
                  {canWrite && employee.fieldAccess?.confidential?.edit && (
                    <div className="flex justify-end">
                      <button type="submit" disabled={saving} className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground">
                        <Save className="h-4 w-4" strokeWidth={1.5} />
                        <span>Save encrypted data</span>
                      </button>
                    </div>
                  )}
                </form>
              )}
            </div>
          )}

          {/* Tab Panel: Audit Trail */}
          {activeTab === 'audit' && (
            <div role="tabpanel" aria-labelledby="tab-audit" className="rounded-xl border border-border bg-surface">
              {auditLogs.length === 0 ? (
                <p className="p-8 text-center text-sm text-muted-foreground">No audit events recorded for this employee yet.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {auditLogs.map((log) => (
                    <li key={log.id} className="flex flex-col gap-1 px-5 py-3 text-xs sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <span className="font-mono text-[11px] text-primary-ink">{log.category}</span>
                        <span className="mx-2 text-muted-foreground">·</span>
                        <span className="font-medium text-foreground">{log.summary}</span>
                      </div>
                      <span className="font-mono text-muted-foreground tabular-nums">
                        {new Date(log.createdAt).toLocaleString()}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
