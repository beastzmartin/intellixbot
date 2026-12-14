'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { BookOpenCheck, CheckCircle2, History, Plus } from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { hrmsApi, type HrmsSubscriptionState } from '@/lib/api/hrms.api';
import { HrmsAccessBanner, HrmsPageHeader } from '@/components/hrms/HrmsShell';
import { PolicyReaderDialog } from '@/components/hrms/PolicyReaderDialog';
import { Dialog } from '@/components/ui/Dialog';
import { cn } from '@/lib/utils';

export default function HrmsPoliciesPage() {
  const { activeWorkspaceId, hasPermission } = useWorkspace();
  const [subState, setSubState] = useState<HrmsSubscriptionState | null>(null);
  const [policies, setPolicies] = useState<any[]>([]);
  const [category, setCategory] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [revisions, setRevisions] = useState<any[] | null>(null);
  const [exceptionTarget, setExceptionTarget] = useState<any | null>(null);
  const [exceptionReason, setExceptionReason] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [readingId, setReadingId] = useState<string | null>(null);

  const [form, setForm] = useState({
    policyGroupId: '',
    code: '',
    title: '',
    category: 'ATTENDANCE',
    scopeType: 'WORKSPACE',
    summary: '',
    content: '',
    requiresAcknowledgment: true,
    allowExceptions: true,
    effectiveFrom: new Date().toISOString().slice(0, 10),
  });

  const canManage = hasPermission('hrms.policies.manage') || hasPermission('hrms.settings.manage');

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    try {
      const st = await hrmsApi.getStatus(activeWorkspaceId);
      setSubState(st);
      if (st.isPersonal || !st.available || st.access === 'BLOCKED') return;
      const list = await hrmsApi.listWorkforcePolicies(activeWorkspaceId, { category });
      setPolicies(list);
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, category]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    await hrmsApi.saveWorkforcePolicy(activeWorkspaceId, {
      ...form,
      policyGroupId: form.policyGroupId || undefined,
    });
    setModalOpen(false);
    setNotice('Workforce policy published.');
    await load();
  };

  const handleException = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !exceptionTarget) return;
    await hrmsApi.createWorkforceRequest(activeWorkspaceId, {
      requestType: 'POLICY_EXCEPTION',
      title: `Policy Exception: ${exceptionTarget.title} v${exceptionTarget.version}`,
      payload: { policyId: exceptionTarget.id, policyCode: exceptionTarget.code },
      reason: exceptionReason,
    });
    setExceptionTarget(null);
    setExceptionReason('');
    setNotice('Policy exception submitted for authorized approval.');
  };

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 px-6 py-6">
      <HrmsPageHeader
        title="Workforce policies"
        subtitle="Versioned attendance, leave, overtime, work schedule, and conduct policies with workspace defaults and employee acknowledgments"
        actions={
          canManage ? (
            <button
              type="button"
              onClick={() => {
                setForm({
                  policyGroupId: '',
                  code: '',
                  title: '',
                  category: 'ATTENDANCE',
                  scopeType: 'WORKSPACE',
                  summary: '',
                  content: '',
                  requiresAcknowledgment: true,
                  allowExceptions: true,
                  effectiveFrom: new Date().toISOString().slice(0, 10),
                });
                setModalOpen(true);
              }}
              className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3.5 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
            >
              <Plus className="h-4 w-4" strokeWidth={1.5} />
              <span>Publish policy</span>
            </button>
          ) : null
        }
      />

      <HrmsAccessBanner state={subState} />

      {notice && (
        <div role="status" className="rounded-xl border border-border bg-surface px-4 py-3 text-sm text-foreground">
          {notice}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {['ALL', 'ATTENDANCE', 'LEAVE', 'OVERTIME', 'WORK_SCHEDULE', 'CONDUCT'].map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategory(cat)}
            className={cn(
              'h-8 rounded-lg border px-3 text-xs font-medium',
              category === cat ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-surface text-muted-foreground hover:text-foreground',
            )}
          >
            {cat === 'ALL' ? 'All policies' : cat.replace('_', ' ')}
          </button>
        ))}
      </div>

      {!loading && policies.length === 0 ? (
        <div className="rounded-xl border border-border bg-surface p-8 text-center">
          <BookOpenCheck className="mx-auto h-6 w-6 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium text-foreground">No workforce policies published yet</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {policies.map((p) => (
            <article key={p.id} className="rounded-xl border border-border bg-surface p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="font-mono text-xs text-muted-foreground">
                    {p.code} · v{p.version} · {p.category} · {p.scopeType}
                  </span>
                  <h2 className="mt-1 text-base font-medium text-foreground">{p.title}</h2>
                </div>
                {p.acknowledgmentCount != null && (
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {p.acknowledgmentCount}/{p.totalActiveEmployees} acknowledged
                  </span>
                )}
              </div>

              {p.summary && <p className="mt-2 text-xs text-muted-foreground">{p.summary}</p>}
              <p className="mt-3 line-clamp-4 whitespace-pre-wrap text-xs text-foreground">{p.content}</p>
              <button
                type="button"
                onClick={() => setReadingId(p.id)}
                className="mt-2 text-xs font-medium text-primary underline-offset-2 hover:underline"
              >
                Read the full policy
              </button>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs">
                <span className="font-mono text-muted-foreground tabular-nums">
                  Effective {new Date(p.effectiveFrom).toISOString().slice(0, 10)}
                </span>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void hrmsApi.getPolicyRevisions(activeWorkspaceId!, p.policyGroupId).then(setRevisions)}
                    className="inline-flex h-7 items-center gap-1 rounded border border-border px-2 text-muted-foreground hover:text-foreground"
                  >
                    <History className="h-3.5 w-3.5" /> Revisions
                  </button>
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => {
                        setForm({
                          policyGroupId: p.policyGroupId,
                          code: p.code,
                          title: p.title,
                          category: p.category,
                          scopeType: p.scopeType,
                          summary: p.summary || '',
                          content: p.content,
                          requiresAcknowledgment: p.requiresAcknowledgment,
                          allowExceptions: p.allowExceptions,
                          effectiveFrom: new Date().toISOString().slice(0, 10),
                        });
                        setModalOpen(true);
                      }}
                      className="h-7 rounded border border-border px-2 text-foreground hover:bg-surface-hover"
                    >
                      New version
                    </button>
                  )}
                  {p.allowExceptions && (
                    <button
                      type="button"
                      onClick={() => setExceptionTarget(p)}
                      className="h-7 rounded border border-border px-2 text-muted-foreground hover:text-foreground"
                    >
                      Request exception
                    </button>
                  )}
                  {p.requiresAcknowledgment && p.appliesToMe && !p.acknowledgedByMe && (
                    <button
                      type="button"
                      onClick={() => setReadingId(p.id)}
                      className="inline-flex h-7 items-center gap-1 rounded bg-primary px-2.5 font-medium text-primary-foreground"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> Read and acknowledge
                    </button>
                  )}
                  {p.acknowledgedByMe && (
                    <span className="inline-flex h-7 items-center gap-1 px-2 text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Acknowledged
                    </span>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {activeWorkspaceId && (
        <PolicyReaderDialog
          workspaceId={activeWorkspaceId}
          policyId={readingId}
          onClose={() => setReadingId(null)}
          onAcknowledged={(policy) => {
            setReadingId(null);
            setNotice(`You acknowledged ${policy.title}, version ${policy.version}.`);
            void load();
          }}
        />
      )}

      <Dialog open={modalOpen} onClose={() => setModalOpen(false)} title={form.policyGroupId ? 'Publish new policy revision' : 'Create workforce policy'}>
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="pol-code" className="text-xs font-medium">Policy code</label>
              <input id="pol-code" required value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm" />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="pol-cat" className="text-xs font-medium">Category</label>
              <select id="pol-cat" value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm">
                <option value="ATTENDANCE">Attendance</option>
                <option value="LEAVE">Leave</option>
                <option value="OVERTIME">Overtime</option>
                <option value="WORK_SCHEDULE">Work schedule</option>
                <option value="CONDUCT">Employee conduct</option>
              </select>
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="pol-title" className="text-xs font-medium">Title</label>
            <input id="pol-title" required value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="pol-sc" className="text-xs font-medium">Scope</label>
              <select id="pol-sc" value={form.scopeType} onChange={(e) => setForm((f) => ({ ...f, scopeType: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm">
                <option value="WORKSPACE">Workspace default</option>
                <option value="DEPARTMENT">Department override</option>
                <option value="BRANCH">Branch override</option>
                <option value="EMPLOYEE">Employee override</option>
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="pol-ef" className="text-xs font-medium">Effective from</label>
              <input id="pol-ef" type="date" required value={form.effectiveFrom} onChange={(e) => setForm((f) => ({ ...f, effectiveFrom: e.target.value }))} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm" />
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="pol-content" className="text-xs font-medium">Policy text</label>
            <textarea id="pol-content" rows={4} required value={form.content} onChange={(e) => setForm((f) => ({ ...f, content: e.target.value }))} className="rounded-lg border border-border bg-surface p-3 text-sm" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModalOpen(false)} className="h-9 rounded-lg border border-border px-3 text-xs">Cancel</button>
            <button type="submit" className="h-9 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground">Publish policy</button>
          </div>
        </form>
      </Dialog>

      <Dialog open={Boolean(revisions)} onClose={() => setRevisions(null)} title="Policy revision history">
        <ul className="divide-y divide-border text-xs">
          {(revisions || []).map((r) => (
            <li key={r.id} className="py-2.5">
              <div className="flex justify-between font-medium text-foreground">
                <span>v{r.version} ({r.status})</span>
                <span className="font-mono text-muted-foreground tabular-nums">{new Date(r.effectiveFrom).toISOString().slice(0, 10)}</span>
              </div>
              <p className="mt-1 text-muted-foreground">{r.summary || r.content.slice(0, 140)}</p>
            </li>
          ))}
        </ul>
      </Dialog>

      <Dialog open={Boolean(exceptionTarget)} onClose={() => setExceptionTarget(null)} title="Request policy exception">
        <form onSubmit={handleException} className="space-y-4">
          <div className="flex flex-col gap-1">
            <label htmlFor="exc-reason" className="text-xs font-medium">Justification for authorized approval</label>
            <textarea id="exc-reason" rows={3} required value={exceptionReason} onChange={(e) => setExceptionReason(e.target.value)} className="rounded-lg border border-border bg-surface p-3 text-sm" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setExceptionTarget(null)} className="h-9 rounded-lg border border-border px-3 text-xs">Cancel</button>
            <button type="submit" className="h-9 rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground">Submit exception</button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
