'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  Bell,
  CheckCircle2,
  Download,
  FilePlus2,
  FileText,
  Lock,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import {
  hrmsApi,
  type HrmsDocumentItem,
  type HrmsEmployee,
  type HrmsSubscriptionState,
} from '@/lib/api/hrms.api';
import {
  DOC_CATEGORY_LABELS,
  EmployeeCodeTag,
  HrmsAccessBanner,
  HrmsPageHeader,
} from '@/components/hrms/HrmsShell';
import { cn } from '@/lib/utils';

type DocTab = 'documents' | 'templates';

export default function HrmsDocumentsPage() {
  const searchParams = useSearchParams();
  const { activeWorkspaceId, hasPermission } = useWorkspace();

  const [subState, setSubState] = useState<HrmsSubscriptionState | null>(null);
  const [tab, setTab] = useState<DocTab>('documents');
  const [docs, setDocs] = useState<HrmsDocumentItem[]>([]);
  const [templates, setTemplates] = useState<any[]>([]);
  const [employees, setEmployees] = useState<HrmsEmployee[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('ALL');
  const [status, setStatus] = useState(searchParams?.get('status') || 'ALL');
  const [pendingAckOnly, setPendingAckOnly] = useState(false);

  // Upload / generate forms
  const [uploadEmpId, setUploadEmpId] = useState('');
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadCategory, setUploadCategory] = useState('OFFER_LETTER');
  const [uploadExpiry, setUploadExpiry] = useState('');
  const [uploadConfidential, setUploadConfidential] = useState(false);
  const [uploadAck, setUploadAck] = useState(true);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  // Template form
  const [tplName, setTplName] = useState('');
  const [tplCategory, setTplCategory] = useState('OFFER_LETTER');
  const [tplAck, setTplAck] = useState(true);
  const [tplConf, setTplConf] = useState(false);
  const [tplBody, setTplBody] = useState(
    'Dear {{employee.fullName}},\n\nWelcome to {{workspace.name}} as {{employee.designation}} ({{employee.employeeCode}}) starting {{employee.joiningDate}}.\n\nSincerely,\nHR Team',
  );
  const [genTemplateId, setGenTemplateId] = useState('');
  const [genEmployeeId, setGenEmployeeId] = useState('');

  const canManage = subState?.access === 'FULL' && hasPermission('hrms.documents.manage');

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    setError(null);
    try {
      const st = await hrmsApi.getStatus(activeWorkspaceId);
      setSubState(st);
      if (st.isPersonal || !st.available || st.access === 'BLOCKED') return;
      const [d, t, dir] = await Promise.all([
        hrmsApi.listDocuments(activeWorkspaceId, {
          search: search.trim() || undefined,
          category,
          status,
          pendingAcknowledgment: pendingAckOnly ? 'true' : undefined,
        }),
        hrmsApi.listTemplates(activeWorkspaceId).catch(() => []),
        hrmsApi.listEmployees(activeWorkspaceId, { pageSize: 200 }).catch(() => ({ items: [] })),
      ]);
      setDocs(d);
      setTemplates(t);
      setEmployees(dir.items || []);
    } catch (e: any) {
      setError(e?.message || 'Unable to load documents');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, search, category, status, pendingAckOnly]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 150);
    return () => clearTimeout(timer);
  }, [load]);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !uploadEmpId || !uploadTitle.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append('title', uploadTitle.trim());
      fd.append('category', uploadCategory);
      if (uploadExpiry) fd.append('expiryDate', uploadExpiry);
      fd.append('isConfidential', String(uploadConfidential));
      if (uploadAck !== undefined) fd.append('requiresAcknowledgment', String(uploadAck));
      fd.append(
        'idempotencyKey',
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      );
      if (uploadFile) fd.append('file', uploadFile);
      await hrmsApi.uploadDocument(activeWorkspaceId, uploadEmpId, fd);
      setUploadTitle('');
      setUploadExpiry('');
      setUploadFile(null);
      setNotice('Employee document uploaded.');
      await load();
    } catch (err: any) {
      setError(err?.message || 'Upload failed');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !tplName.trim() || !tplBody.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await hrmsApi.saveTemplate(activeWorkspaceId, {
        name: tplName.trim(),
        category: tplCategory,
        bodyTemplate: tplBody,
        requiresAcknowledgment: tplAck,
        isConfidential: tplConf,
      });
      setTplName('');
      setNotice('Document template saved.');
      await load();
    } catch (err: any) {
      setError(err?.message || 'Unable to save template');
    } finally {
      setBusy(false);
    }
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !genTemplateId || !genEmployeeId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await hrmsApi.generateDocumentFromTemplate(activeWorkspaceId, genEmployeeId, {
        templateId: genTemplateId,
      });
      setNotice('Document generated from template and added to employee record.');
      setTab('documents');
      await load();
    } catch (err: any) {
      setError(err?.message || 'Generation failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 px-6 py-6">
      <HrmsPageHeader
        title="Employee documents"
        subtitle="Categorized records, document templates, version history, expiry tracking, and acknowledgments"
        actions={
          canManage && (
            <button
              type="button"
              onClick={() =>
                activeWorkspaceId &&
                void hrmsApi.sendExpiryReminders(activeWorkspaceId).then((r) => {
                  setNotice(`Processed ${r.remindersProcessed} document expiry reminders.`);
                  return load();
                })
              }
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-medium text-foreground hover:bg-surface-hover"
            >
              <Bell className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
              <span>Send expiry reminders</span>
            </button>
          )
        }
      />

      <HrmsAccessBanner state={subState} />

      {error && <div className="rounded-lg border border-destructive/30 bg-surface px-4 py-3 text-sm text-destructive">{error}</div>}
      {notice && <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-4 py-2.5 text-sm text-emerald-700 dark:text-emerald-400">{notice}</div>}

      {subState?.available && subState.access !== 'BLOCKED' && (
        <>
          <div className="border-b border-border">
            <div role="tablist" aria-label="Document views" className="flex gap-1 overflow-x-auto">
              {([
                { key: 'documents', label: `Repository (${docs.length})` },
                { key: 'templates', label: `Templates (${templates.length})` },
              ] as const).map((t) => {
                const selected = tab === t.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setTab(t.key)}
                    className={cn(
                      'relative shrink-0 px-3.5 py-2.5 text-sm font-medium transition-colors',
                      selected ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {t.label}
                    {selected && <span aria-hidden="true" className="absolute inset-x-0 bottom-0 border-b-2 border-primary" />}
                  </button>
                );
              })}
            </div>
          </div>

          {tab === 'documents' ? (
            <div className="space-y-4">
              {canManage && (
                <form onSubmit={handleUpload} className="rounded-xl border border-border bg-surface p-5 space-y-3">
                  <h2 className="text-sm font-medium text-foreground">Upload employee document</h2>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                    <select
                      required
                      value={uploadEmpId}
                      onChange={(e) => setUploadEmpId(e.target.value)}
                      className="h-9 rounded-lg border border-input-border bg-input px-2.5 text-sm"
                    >
                      <option value="">Select employee *</option>
                      {employees.map((emp) => (
                        <option key={emp.id} value={emp.id}>{emp.fullName} ({emp.employeeCode})</option>
                      ))}
                    </select>
                    <input
                      required
                      value={uploadTitle}
                      onChange={(e) => setUploadTitle(e.target.value)}
                      placeholder="Document title *"
                      className="h-9 rounded-lg border border-input-border bg-input px-3 text-sm"
                    />
                    <select
                      value={uploadCategory}
                      onChange={(e) => setUploadCategory(e.target.value)}
                      className="h-9 rounded-lg border border-input-border bg-input px-2.5 text-sm"
                    >
                      {Object.entries(DOC_CATEGORY_LABELS).map(([k, l]) => (
                        <option key={k} value={k}>{l}</option>
                      ))}
                    </select>
                    <input
                      type="date"
                      value={uploadExpiry}
                      onChange={(e) => setUploadExpiry(e.target.value)}
                      aria-label="Expiry date"
                      className="h-9 rounded-lg border border-input-border bg-input px-3 text-sm"
                    />
                    <input
                      type="file"
                      onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                      className="h-9 rounded-lg border border-input-border bg-input px-2 py-1.5 text-xs"
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-4 text-xs text-muted-foreground">
                      <label className="inline-flex items-center gap-1.5">
                        <input type="checkbox" checked={uploadConfidential} onChange={(e) => setUploadConfidential(e.target.checked)} />
                        <span>Confidential (HR only)</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5">
                        <input type="checkbox" checked={uploadAck} onChange={(e) => setUploadAck(e.target.checked)} />
                        <span>Requires acknowledgment</span>
                      </label>
                    </div>
                    <button
                      type="submit"
                      disabled={busy}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-medium text-primary-foreground"
                    >
                      <Upload className="h-3.5 w-3.5" strokeWidth={1.5} />
                      <span>Upload document</span>
                    </button>
                  </div>
                </form>
              )}

              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface p-3.5">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" strokeWidth={1.5} />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search title, document number, or employee"
                    className="h-9 w-full rounded-lg border border-input-border bg-input pl-9 pr-3 text-sm"
                  />
                </div>
                <select value={category} onChange={(e) => setCategory(e.target.value)} className="h-9 rounded-lg border border-input-border bg-input px-2.5 text-xs">
                  <option value="ALL">All categories</option>
                  {Object.entries(DOC_CATEGORY_LABELS).map(([k, l]) => (
                    <option key={k} value={k}>{l}</option>
                  ))}
                </select>
                <select value={status} onChange={(e) => setStatus(e.target.value)} className="h-9 rounded-lg border border-input-border bg-input px-2.5 text-xs">
                  <option value="ALL">All statuses</option>
                  <option value="ACTIVE">Active</option>
                  <option value="EXPIRING_SOON">Expiring soon</option>
                  <option value="EXPIRED">Expired</option>
                </select>
                <label className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-2.5 text-xs text-muted-foreground">
                  <input type="checkbox" checked={pendingAckOnly} onChange={(e) => setPendingAckOnly(e.target.checked)} />
                  <span>Pending acknowledgment</span>
                </label>
              </div>

              {loading ? (
                <div className="space-y-2 rounded-xl border border-border bg-surface p-5">
                  {[1, 2, 3].map((i) => <div key={i} className="h-12 rounded-lg bg-muted/60" />)}
                </div>
              ) : docs.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border bg-surface p-10 text-center">
                  <p className="text-sm font-medium text-foreground">No employee documents found</p>
                  <p className="mt-1 text-xs text-muted-foreground">Upload a document or generate one from a template.</p>
                </div>
              ) : (
                <div tabIndex={0} role="region" aria-label="Employee documents table" className="overflow-x-auto rounded-xl border border-border bg-surface">
                  <table className="w-full min-w-[820px] border-collapse text-left text-sm">
                    <thead className="border-b border-border bg-muted/40 text-xs font-medium text-muted-foreground">
                      <tr>
                        <th scope="col" className="px-4 py-3">Document</th>
                        <th scope="col" className="px-4 py-3">Employee</th>
                        <th scope="col" className="px-4 py-3">Category</th>
                        <th scope="col" className="px-4 py-3">Expiry</th>
                        <th scope="col" className="px-4 py-3">Acknowledgment</th>
                        <th scope="col" className="px-4 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {docs.map((doc) => (
                        <tr key={doc.id} className="hover:bg-surface-hover">
                          <th scope="row" className="px-4 py-3 font-normal">
                            <div className="flex items-center gap-2">
                              <FileText className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.5} />
                              <span className="font-medium text-foreground">{doc.title}</span>
                              <span className="font-mono text-[11px] text-muted-foreground">v{doc.currentVersion}</span>
                              {doc.isConfidential && <Lock className="h-3.5 w-3.5 text-amber-600" />}
                            </div>
                          </th>
                          <td className="px-4 py-3 text-xs">
                            {doc.employee && (
                              <Link href={`/hrms/employees/${doc.employee.id}`} className="inline-flex items-center gap-2 hover:underline">
                                <EmployeeCodeTag code={doc.employee.employeeCode} />
                                <span className="text-foreground">{doc.employee.fullName}</span>
                              </Link>
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs text-muted-foreground">
                            {DOC_CATEGORY_LABELS[doc.category] || doc.category}
                          </td>
                          <td className="px-4 py-3 text-xs font-mono tabular-nums">
                            {doc.expiryDate ? (
                              <span
                                className={cn(
                                  doc.computedStatus === 'EXPIRED'
                                    ? 'text-destructive'
                                    : doc.computedStatus === 'EXPIRING_SOON'
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : 'text-muted-foreground',
                                )}
                              >
                                {doc.expiryDate.slice(0, 10)}
                              </span>
                            ) : (
                              <span className="text-muted-foreground">No expiry</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-xs">
                            {doc.acknowledgedAt ? (
                              <span className="text-emerald-700 dark:text-emerald-400">Acknowledged</span>
                            ) : doc.requiresAcknowledgment ? (
                              <span className="text-amber-700 dark:text-amber-400">Pending</span>
                            ) : (
                              <span className="text-muted-foreground">Not required</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {doc.requiresAcknowledgment && !doc.acknowledgedAt && subState?.access === 'FULL' && (
                                <button
                                  type="button"
                                  title="Acknowledge"
                                  onClick={() => activeWorkspaceId && void hrmsApi.acknowledgeDocument(activeWorkspaceId, doc.id).then(load)}
                                  className="rounded-md border border-border p-1.5 text-emerald-600 hover:bg-surface-hover"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                title="Download"
                                onClick={() => activeWorkspaceId && void hrmsApi.downloadDocument(activeWorkspaceId, doc.id, doc.title)}
                                className="rounded-md border border-border p-1.5 text-foreground hover:bg-surface-hover"
                              >
                                <Download className="h-3.5 w-3.5" />
                              </button>
                              {canManage && (
                                <button
                                  type="button"
                                  title="Delete"
                                  onClick={() => activeWorkspaceId && void hrmsApi.deleteDocument(activeWorkspaceId, doc.id).then(load)}
                                  className="rounded-md border border-border p-1.5 text-muted-foreground hover:text-destructive"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              {canManage && (
                <form onSubmit={handleCreateTemplate} className="rounded-xl border border-border bg-surface p-5 space-y-3">
                  <h2 className="text-sm font-medium text-foreground">Create document template</h2>
                  <p className="text-xs text-muted-foreground">
                    Available placeholders: <code className="font-mono">{'{{employee.fullName}}'}</code>, <code className="font-mono">{'{{employee.employeeCode}}'}</code>, <code className="font-mono">{'{{employee.designation}}'}</code>, <code className="font-mono">{'{{employee.department}}'}</code>, <code className="font-mono">{'{{workspace.name}}'}</code>
                  </p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <input
                      required
                      value={tplName}
                      onChange={(e) => setTplName(e.target.value)}
                      placeholder="Template name *"
                      className="h-9 rounded-lg border border-input-border bg-input px-3 text-sm"
                    />
                    <select
                      value={tplCategory}
                      onChange={(e) => setTplCategory(e.target.value)}
                      className="h-9 rounded-lg border border-input-border bg-input px-2.5 text-sm"
                    >
                      {Object.entries(DOC_CATEGORY_LABELS).map(([k, l]) => (
                        <option key={k} value={k}>{l}</option>
                      ))}
                    </select>
                  </div>
                  <textarea
                    required
                    rows={6}
                    value={tplBody}
                    onChange={(e) => setTplBody(e.target.value)}
                    className="w-full rounded-lg border border-input-border bg-input p-3 font-mono text-xs"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-4 text-xs text-muted-foreground">
                      <label className="inline-flex items-center gap-1.5">
                        <input type="checkbox" checked={tplAck} onChange={(e) => setTplAck(e.target.checked)} />
                        <span>Require acknowledgment</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5">
                        <input type="checkbox" checked={tplConf} onChange={(e) => setTplConf(e.target.checked)} />
                        <span>Confidential</span>
                      </label>
                    </div>
                    <button type="submit" disabled={busy} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-medium text-primary-foreground">
                      <Plus className="h-3.5 w-3.5" />
                      <span>Save template</span>
                    </button>
                  </div>
                </form>
              )}

              <div className="space-y-4">
                {canManage && templates.length > 0 && (
                  <form onSubmit={handleGenerate} className="rounded-xl border border-border bg-surface p-5 space-y-3">
                    <h2 className="text-sm font-medium text-foreground">Generate document for employee</h2>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <select
                        required
                        value={genTemplateId}
                        onChange={(e) => setGenTemplateId(e.target.value)}
                        className="h-9 rounded-lg border border-input-border bg-input px-2.5 text-sm"
                      >
                        <option value="">Choose template *</option>
                        {templates.map((t) => (
                          <option key={t.id} value={t.id}>{t.name}</option>
                        ))}
                      </select>
                      <select
                        required
                        value={genEmployeeId}
                        onChange={(e) => setGenEmployeeId(e.target.value)}
                        className="h-9 rounded-lg border border-input-border bg-input px-2.5 text-sm"
                      >
                        <option value="">Choose employee *</option>
                        {employees.map((e) => (
                          <option key={e.id} value={e.id}>{e.fullName} ({e.employeeCode})</option>
                        ))}
                      </select>
                    </div>
                    <div className="flex justify-end">
                      <button type="submit" disabled={busy} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-xs font-medium text-primary-foreground">
                        <FilePlus2 className="h-3.5 w-3.5" />
                        <span>Generate document</span>
                      </button>
                    </div>
                  </form>
                )}

                <div className="rounded-xl border border-border bg-surface p-5">
                  <h2 className="text-sm font-medium text-foreground">Saved templates</h2>
                  {templates.length === 0 ? (
                    <p className="mt-3 text-xs text-muted-foreground">No templates created yet.</p>
                  ) : (
                    <ul className="mt-3 divide-y divide-border">
                      {templates.map((t) => (
                        <li key={t.id} className="flex items-center justify-between gap-3 py-3 text-xs">
                          <div className="min-w-0">
                            <p className="font-medium text-foreground">{t.name}</p>
                            <p className="text-muted-foreground">
                              {DOC_CATEGORY_LABELS[t.category] || t.category} · v{t.version}
                            </p>
                          </div>
                          {canManage && (
                            <button
                              type="button"
                              onClick={() => activeWorkspaceId && void hrmsApi.deleteTemplate(activeWorkspaceId, t.id).then(load)}
                              className="text-muted-foreground hover:text-destructive"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
